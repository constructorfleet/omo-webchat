package session

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"sync"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/coldhistory"
	"github.com/DevNewbie1826/omo-webchat/internal/fileid"
	"github.com/DevNewbie1826/omo-webchat/internal/fileio"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
)

const todoProjectionReadTimeout = 30 * time.Second

// todoReadState belongs to the bound Session even after provider eviction.
// mu serializes readers; lifecycleMu protects the file-observation fields.
type todoReadFile interface {
	io.ReadSeeker
	io.ReaderAt
	io.Closer
	Stat() (os.FileInfo, error)
}

type todoReadState struct {
	mu             sync.Mutex
	identity       os.FileInfo
	observed       bool
	boundary       string
	selectedLeaf   string
	selectionKnown bool
	fileSize       int64
	fileEnd        string
	branchCount    int
	fold           TodoFold
	ids            map[string]struct{}
	cached         bool
	open           func(context.Context, string) (todoReadFile, error)
}

// ReadTodoProjection never acquires, resumes, prepares a write, or publishes
// transcript frames. Resident reads use one epoch-local suffix request; closed
// or unloaded sessions read disk only. Errors carry no replacement state.
func (s *Session) ReadTodoProjection(ctx context.Context) (TodoProjection, error) {
	ctx, cancel := context.WithTimeout(ctx, todoProjectionReadTimeout)
	defer cancel()
	s.todoRead.mu.Lock()
	defer s.todoRead.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return TodoProjection{}, err
	}
	s.lifecycleMu.Lock()
	route, epoch, path, id := s.routingID, s.epoch, s.sessionFile, s.durableID
	closed, resumable, invalidated := s.closed, s.resumable, s.invalidated
	resident := !closed && !resumable && !invalidated
	identity := s.queueFileIdentity
	absentAllowed := resident && !s.resumed && !s.inPlace && !s.sessionFileObserved && !s.todoRead.observed && identity == nil && errors.Is(s.queueFileErr, os.ErrNotExist)
	boundary := s.todoRead.boundary
	selectedLeaf, selectionKnown := s.todoRead.selectedLeaf, s.todoRead.selectionKnown
	quarantine, closing := s.quarantineErr, s.closing
	s.lifecycleMu.Unlock()
	if quarantine != nil {
		return TodoProjection{}, quarantine
	}
	if closing {
		return TodoProjection{}, ErrSessionClosed
	}
	if resident && !s.client.EpochCurrent(epoch) {
		return TodoProjection{}, omorpc.ErrEpochMismatch
	}
	before, err := fileid.Lstat(path)
	var source io.ReadSeeker
	var file todoReadFile
	if errors.Is(err, os.ErrNotExist) && absentAllowed {
		header, marshalErr := json.Marshal(map[string]string{"type": "session", "id": id})
		if marshalErr != nil {
			return TodoProjection{}, marshalErr
		}
		source = bytes.NewReader(append(header, '\n'))
	} else if err == nil {
		s.lifecycleMu.Lock()
		s.todoRead.observed = true
		s.lifecycleMu.Unlock()
		if err := queueFileIdentityError(nil, before); err != nil {
			return TodoProjection{}, err
		}
		if s.todoRead.open == nil {
			file, err = fileio.Open(path)
		} else {
			file, err = s.todoRead.open(ctx, path)
		}
		if err != nil {
			return TodoProjection{}, err
		}
		defer file.Close()
		if err := checkQueueSnapshot(path, file, before); err != nil {
			return TodoProjection{}, err
		}
		source = io.NewSectionReader(file, 0, before.Size())
	} else {
		return TodoProjection{}, err
	}
	checkFile := func() error {
		if file != nil {
			return checkQueueSnapshot(path, file, before)
		}
		if _, err := fileid.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			if err != nil {
				return err
			}
			return fmt.Errorf("%w: native session file appeared during todo read", errIncompleteHistory)
		}
		return nil
	}
	var tailReadSince string
	var tailRead *coldhistory.SelectedTail
	readResidentTail := func(ctx context.Context, end string) ([]json.RawMessage, string, error) {
		if err := checkFile(); err != nil {
			return nil, "", err
		}
		if tailRead != nil && tailReadSince == end {
			return tailRead.Entries, tailRead.LeafID, nil
		}
		resp, responseEpoch, err := s.client.CallInEpochToken(ctx, epoch, omorpc.GetEntries{SessionID: route, Since: end})
		if err != nil {
			return nil, "", err
		}
		if responseEpoch != epoch || resp.SessionID != route {
			return nil, "", omorpc.ErrEpochMismatch
		}
		var wire struct {
			Entries []json.RawMessage
			LeafID  json.RawMessage
		}
		if json.Unmarshal(resp.Data, &wire) != nil || wire.Entries == nil || len(wire.LeafID) == 0 {
			return nil, "", errIncompleteHistory
		}
		var leaf string
		if err := json.Unmarshal(wire.LeafID, &leaf); err != nil {
			return nil, "", errIncompleteHistory
		}
		tailReadSince = end
		tailRead = &coldhistory.SelectedTail{Entries: wire.Entries, LeafID: leaf}
		return wire.Entries, leaf, nil
	}
	commit := func(update todoReadUpdate) error {
		if err := checkFile(); err != nil {
			return err
		}
		s.lifecycleMu.Lock()
		defer s.lifecycleMu.Unlock()
		if err := ctx.Err(); err != nil {
			return err
		}
		if s.routingID != route || s.epoch != epoch || s.sessionFile != path || s.durableID != id || s.closed != closed || s.resumable != resumable || s.invalidated != invalidated || s.closing || s.quarantineErr != nil {
			return omorpc.ErrEpochMismatch
		}
		if resident && !s.client.EpochCurrent(epoch) {
			return omorpc.ErrEpochMismatch
		}
		if before != nil {
			s.todoRead.identity = before
			s.todoRead.fileSize = before.Size()
			s.todoRead.fileEnd = update.fileEnd
			s.todoRead.branchCount = update.branchCount
			s.todoRead.fold = update.fold
			s.todoRead.ids = update.ids
			s.todoRead.cached = true
		}
		s.todoRead.selectedLeaf = update.selectedLeaf
		s.todoRead.selectionKnown = true
		if resident {
			s.todoRead.boundary = update.boundary
		}
		return nil
	}
	if file != nil && s.todoRead.cached && s.todoRead.identity != nil &&
		os.SameFile(s.todoRead.identity, before) && before.Size() >= s.todoRead.fileSize &&
		(before.Size() > s.todoRead.fileSize || before.ModTime().Equal(s.todoRead.identity.ModTime())) {
		update, ok, err := continueTodoProjection(
			ctx, file, before, s.todoRead.fileSize, s.todoRead.fileEnd, s.todoRead.boundary,
			s.todoRead.selectedLeaf, s.todoRead.branchCount, s.todoRead.fold, s.todoRead.ids, resident,
			readResidentTail,
		)
		if err != nil {
			return TodoProjection{}, err
		}
		if ok {
			if err := commit(update); err != nil {
				return TodoProjection{}, err
			}
			return update.projection, nil
		}
	}
	options := coldhistory.SelectedOptions{ExpectedSessionID: id}
	diskEnd, diskEndKnown := "", false
	if !resident {
		options.RequiredEntryID = boundary
		if selectionKnown {
			// Eviction is not a branch selection. Preserve the resident leaf
			// at its file-order boundary; only an advanced disk end selects anew.
			options.ResolveTail = func(_ context.Context, end string) (coldhistory.SelectedTail, error) {
				leaf := end
				if end == boundary {
					leaf = selectedLeaf
				}
				return coldhistory.SelectedTail{LeafID: leaf}, nil
			}
		}
	}
	if resident {
		options.ResolveTail = func(ctx context.Context, end string) (coldhistory.SelectedTail, error) {
			diskEnd, diskEndKnown = end, true
			entries, leaf, err := readResidentTail(ctx, end)
			return coldhistory.SelectedTail{Entries: entries, LeafID: leaf}, err
		}
	}
	var fold TodoFold
	selected, err := coldhistory.ReadSelectedBranch(ctx, source, options, fold.Consume)
	if err != nil {
		return TodoProjection{}, err
	}
	projection, err := fold.Finish(selected.LeafID)
	if err != nil {
		return TodoProjection{}, err
	}
	ids := map[string]struct{}(nil)
	if file != nil {
		ids, err = readTodoFileIDs(ctx, file, before.Size(), id)
		if err != nil {
			return TodoProjection{}, err
		}
	}
	if !diskEndKnown {
		diskEnd = selected.EndID
	}
	update := todoReadUpdate{
		projection: projection, fold: fold, fileEnd: diskEnd, selectedLeaf: selected.LeafID,
		boundary: selected.EndID, branchCount: selected.Total, ids: ids,
	}
	if err := commit(update); err != nil {
		return TodoProjection{}, err
	}
	return projection, nil
}
