package session

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"

	"github.com/DevNewbie1826/omo-webchat/internal/coldhistory"
)

type todoAppendEntry struct {
	id, parent string
	raw        json.RawMessage
}

type todoReadUpdate struct {
	projection   TodoProjection
	fold         TodoFold
	fileEnd      string
	selectedLeaf string
	boundary     string
	branchCount  int
	ids          map[string]struct{}
}

func continueTodoProjection(
	ctx context.Context,
	file todoReadFile,
	before os.FileInfo,
	fileSize int64,
	fileEnd, boundary, selectedLeaf string,
	branchCount int,
	fold TodoFold,
	seenIDs map[string]struct{},
	resident bool,
	readTail func(context.Context, string) ([]json.RawMessage, string, error),
) (todoReadUpdate, bool, error) {
	suffix, ok, err := readTodoAppend(ctx, file, fileSize, before.Size())
	if err != nil || !ok {
		return todoReadUpdate{}, false, err
	}
	diskEnd := fileEnd
	if len(suffix) > 0 {
		diskEnd = suffix[len(suffix)-1].id
	}
	if !linearTodoAppend(fileEnd, suffix) {
		return todoReadUpdate{}, false, nil
	}
	suffixIDs, ok := appendTodoIDs(seenIDs, suffix)
	if !ok {
		return todoReadUpdate{}, false, nil
	}
	if !resident && boundary != "" && boundary != fileEnd {
		persisted := boundary == diskEnd
		for _, entry := range suffix {
			persisted = persisted || entry.id == boundary
		}
		if !persisted {
			return todoReadUpdate{}, false, nil
		}
	}
	entries := suffix
	leaf := diskEnd
	nextBoundary := diskEnd
	if resident {
		rawTail, tailLeaf, err := readTail(ctx, diskEnd)
		if err != nil {
			return todoReadUpdate{}, false, err
		}
		tail, ok, err := parseTodoAppendEntries(ctx, rawTail)
		if err != nil || !ok {
			return todoReadUpdate{}, false, err
		}
		tailKnownIDs := seenIDs
		if len(suffixIDs) > 0 {
			tailKnownIDs = cloneTodoIDs(seenIDs)
			for id := range suffixIDs {
				tailKnownIDs[id] = struct{}{}
			}
		}
		if _, ok := appendTodoIDs(tailKnownIDs, tail); !ok {
			return todoReadUpdate{}, false, nil
		}
		entries = append(append([]todoAppendEntry(nil), suffix...), tail...)
		leaf = tailLeaf
		if len(tail) > 0 {
			nextBoundary = tail[len(tail)-1].id
		}
		if !linearTodoAppend(diskEnd, tail) {
			return todoReadUpdate{}, false, nil
		}
	}
	nextFold, nextCount, ok, err := continueTodoFold(fold, branchCount, selectedLeaf, leaf, entries)
	if err != nil || !ok {
		return todoReadUpdate{}, false, err
	}
	projection, err := nextFold.Finish(leaf)
	if err != nil {
		return todoReadUpdate{}, false, err
	}
	nextIDs := seenIDs
	if len(suffixIDs) > 0 {
		nextIDs = cloneTodoIDs(seenIDs)
		for id := range suffixIDs {
			nextIDs[id] = struct{}{}
		}
	}
	return todoReadUpdate{
		projection: projection, fold: nextFold, fileEnd: diskEnd, selectedLeaf: leaf,
		boundary: nextBoundary, branchCount: nextCount, ids: nextIDs,
	}, true, nil
}

func appendTodoIDs(known map[string]struct{}, entries []todoAppendEntry) (map[string]struct{}, bool) {
	added := make(map[string]struct{}, len(entries))
	for _, entry := range entries {
		if _, exists := known[entry.id]; exists {
			return nil, false
		}
		if _, exists := added[entry.id]; exists {
			return nil, false
		}
		if entry.parent != "" {
			if _, exists := known[entry.parent]; !exists {
				if _, exists := added[entry.parent]; !exists {
					return nil, false
				}
			}
		}
		added[entry.id] = struct{}{}
	}
	return added, true
}

func cloneTodoIDs(ids map[string]struct{}) map[string]struct{} {
	cloned := make(map[string]struct{}, len(ids))
	for id := range ids {
		cloned[id] = struct{}{}
	}
	return cloned
}

func readTodoFileIDs(ctx context.Context, source io.ReaderAt, size int64, expectedSessionID string) (map[string]struct{}, error) {
	scanner := bufio.NewScanner(io.NewSectionReader(source, 0, size))
	scanner.Buffer(make([]byte, coldhistory.DefaultChunkBytes), coldhistory.DefaultMaxLineBytes)
	ids := make(map[string]struct{})
	headerRead := false
	for scanner.Scan() {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		raw := bytes.TrimSpace(scanner.Bytes())
		if len(raw) == 0 {
			continue
		}
		if !headerRead {
			var header struct {
				Type string `json:"type"`
				ID   string `json:"id"`
			}
			if json.Unmarshal(raw, &header) != nil || header.Type != "session" || header.ID != expectedSessionID {
				return nil, coldhistory.ErrInvalidHeader
			}
			headerRead = true
			continue
		}
		entry, ok := parseTodoAppendEntry(raw)
		if !ok {
			return nil, coldhistory.ErrCorruptLine
		}
		if _, exists := ids[entry.id]; exists {
			return nil, coldhistory.ErrDuplicateID
		}
		if entry.parent != "" {
			if _, exists := ids[entry.parent]; !exists {
				return nil, coldhistory.ErrBrokenBranch
			}
		}
		ids[entry.id] = struct{}{}
	}
	if err := scanner.Err(); err != nil {
		return nil, err
	}
	if !headerRead {
		return nil, coldhistory.ErrEmpty
	}
	return ids, nil
}

func linearTodoAppend(parent string, entries []todoAppendEntry) bool {
	for _, entry := range entries {
		if entry.parent != parent {
			return false
		}
		parent = entry.id
	}
	return true
}

func readTodoAppend(ctx context.Context, source io.ReaderAt, start, end int64) ([]todoAppendEntry, bool, error) {
	if start < 0 || end < start {
		return nil, false, nil
	}
	if start == end {
		return nil, true, nil
	}
	var last [1]byte
	if n, err := source.ReadAt(last[:], end-1); err != nil || n != 1 || last[0] != '\n' {
		return nil, false, err
	}
	scanner := bufio.NewScanner(io.NewSectionReader(source, start, end-start))
	scanner.Buffer(make([]byte, coldhistory.DefaultChunkBytes), coldhistory.DefaultMaxLineBytes)
	entries := make([]todoAppendEntry, 0)
	for scanner.Scan() {
		if err := ctx.Err(); err != nil {
			return nil, false, err
		}
		raw := append(json.RawMessage(nil), scanner.Bytes()...)
		if len(bytes.TrimSpace(raw)) == 0 {
			continue
		}
		entry, ok := parseTodoAppendEntry(raw)
		if !ok {
			return nil, false, nil
		}
		entries = append(entries, entry)
	}
	if err := scanner.Err(); err != nil {
		if errors.Is(err, bufio.ErrTooLong) {
			return nil, false, nil
		}
		return nil, false, err
	}
	return entries, true, nil
}

func parseTodoAppendEntries(ctx context.Context, rawEntries []json.RawMessage) ([]todoAppendEntry, bool, error) {
	entries := make([]todoAppendEntry, 0, len(rawEntries))
	totalBytes := 0
	for _, raw := range rawEntries {
		if err := ctx.Err(); err != nil {
			return nil, false, err
		}
		totalBytes += len(raw)
		if len(raw) > coldhistory.DefaultMaxLineBytes || totalBytes > coldhistory.DefaultPageBytes {
			return nil, false, nil
		}
		entry, ok := parseTodoAppendEntry(raw)
		if !ok {
			return nil, false, nil
		}
		entries = append(entries, entry)
	}
	return entries, true, nil
}

func parseTodoAppendEntry(raw json.RawMessage) (todoAppendEntry, bool) {
	var coordinates struct {
		ID       string          `json:"id"`
		Type     string          `json:"type"`
		ParentID json.RawMessage `json:"parentId"`
	}
	if json.Unmarshal(raw, &coordinates) != nil || coordinates.Type == "" || coordinates.Type == "session" || coordinates.ID == "" || len(coordinates.ParentID) == 0 {
		return todoAppendEntry{}, false
	}
	var parent string
	if len(coordinates.ParentID) > 0 && !bytes.Equal(bytes.TrimSpace(coordinates.ParentID), []byte("null")) {
		if json.Unmarshal(coordinates.ParentID, &parent) != nil {
			return todoAppendEntry{}, false
		}
	}
	return todoAppendEntry{id: coordinates.ID, parent: parent, raw: raw}, true
}

func continueTodoFold(fold TodoFold, branchCount int, previousLeaf, leaf string, entries []todoAppendEntry) (TodoFold, int, bool, error) {
	byID := make(map[string]todoAppendEntry, len(entries))
	for _, entry := range entries {
		if _, exists := byID[entry.id]; exists {
			return TodoFold{}, 0, false, nil
		}
		byID[entry.id] = entry
	}
	if leaf == previousLeaf {
		return fold, branchCount, true, nil
	}
	reversed := make([]todoAppendEntry, 0)
	current := leaf
	for steps := 0; current != previousLeaf; steps++ {
		if steps >= len(entries) {
			return TodoFold{}, 0, false, nil
		}
		entry, ok := byID[current]
		if !ok {
			return TodoFold{}, 0, false, nil
		}
		reversed = append(reversed, entry)
		current = entry.parent
	}
	next := fold
	for i := len(reversed) - 1; i >= 0; i-- {
		if err := next.Consume(coldhistory.Metadata{}, coldhistory.Page{
			Entries: []json.RawMessage{reversed[i].raw},
			Start:   branchCount,
		}); err != nil {
			return TodoFold{}, 0, false, err
		}
		branchCount++
	}
	return next, branchCount, true, nil
}
