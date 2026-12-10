package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/coldhistory"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

const (
	// taskTranscriptTailEntries and taskTranscriptTailBytes bound the first
	// page of a subagent transcript; older entries load through before=.
	taskTranscriptTailEntries = 200
	taskTranscriptTailBytes   = 4 << 20
	// taskLineageMaxDepth bounds the ancestor walk from a nested task up to
	// the chat, so a record cycle can never loop.
	taskLineageMaxDepth = 16
)

// taskIDPattern admits task ids as omo-task writes them (st_01a2624f). The id
// names a file and a directory inside the owner's task store, so nothing that
// could address another path is accepted.
var taskIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// taskRecord is the subset of an omo-task record a transcript view needs.
// Every field is read leniently: a malformed optional field is empty, never
// a reason to drop the record.
type taskRecord struct {
	TaskID, Status, Name, TaskSummary, AgentType, Category, Model string
	CreatedAt, StartedAt, UpdatedAt, ErrorMessage                 string
	ParentSessionID, RootSessionID, ChildSessionID                string
	SessionPath                                                   string
	Depth                                                         int
}

type taskTranscriptTask struct {
	TaskID       string `json:"task_id"`
	Name         string `json:"name"`
	Status       string `json:"status"`
	TaskSummary  string `json:"task_summary,omitempty"`
	AgentType    string `json:"agent_type,omitempty"`
	Category     string `json:"category,omitempty"`
	Model        string `json:"model,omitempty"`
	CreatedAt    string `json:"created_at,omitempty"`
	StartedAt    string `json:"started_at,omitempty"`
	UpdatedAt    string `json:"updated_at,omitempty"`
	ErrorMessage string `json:"error_message,omitempty"`
	Depth        int    `json:"depth,omitempty"`
}

type taskLineageItem struct {
	TaskID      string `json:"task_id"`
	Name        string `json:"name"`
	TaskSummary string `json:"task_summary,omitempty"`
}

// taskTranscriptResponse is one read of a subagent transcript. Mode tells the
// client how Entries joins what it holds: "tail" replaces it, "delta" appends
// after the cursor it sent, "before" prepends an older page.
type taskTranscriptResponse struct {
	Task            taskTranscriptTask `json:"task"`
	Lineage         []taskLineageItem  `json:"lineage"`
	SessionID       string             `json:"sessionId"`
	Mode            string             `json:"mode"`
	Entries         json.RawMessage    `json:"entries"`
	HistoryComplete bool               `json:"historyComplete"`
}

var errTaskNotInChat = errors.New("task does not belong to this chat")

func parseTaskRecord(data []byte) (taskRecord, bool) {
	var fields map[string]json.RawMessage
	if json.Unmarshal(data, &fields) != nil || fields == nil {
		return taskRecord{}, false
	}
	record := taskRecord{
		TaskID:          jsonString(fields["task_id"]),
		Status:          jsonString(fields["status"]),
		Name:            clipTaskText(jsonString(fields["name"])),
		TaskSummary:     clipTaskText(jsonString(fields["task_summary"])),
		AgentType:       clipTaskText(jsonString(fields["agent_type"])),
		Category:        clipTaskText(jsonString(fields["category"])),
		Model:           clipTaskText(taskModelLabel(fields)),
		CreatedAt:       clipTaskText(jsonString(fields["created_at"])),
		StartedAt:       clipTaskText(jsonString(fields["started_at"])),
		UpdatedAt:       clipTaskText(jsonString(fields["updated_at"])),
		ErrorMessage:    clipTaskText(jsonString(fields["error_message"])),
		ParentSessionID: jsonString(fields["parent_session_id"]),
		RootSessionID:   jsonString(fields["root_session_id"]),
		ChildSessionID:  jsonString(fields["child_session_id"]),
	}
	if record.TaskID == "" || record.Status == "" {
		return taskRecord{}, false
	}
	if record.Name == "" {
		record.Name = record.TaskID
	}
	var host map[string]json.RawMessage
	if json.Unmarshal(fields["host_session"], &host) == nil {
		record.SessionPath = jsonString(host["session_path"])
	}
	_ = json.Unmarshal(fields["depth"], &record.Depth)
	return record, true
}

// taskModelLabel prefers the model the task actually ran on: omo-task records
// effective_model/resolved_model as {display} objects and model as a string.
func taskModelLabel(fields map[string]json.RawMessage) string {
	for _, key := range []string{"effective_model", "resolved_model"} {
		var object map[string]json.RawMessage
		if json.Unmarshal(fields[key], &object) == nil {
			if display := jsonString(object["display"]); display != "" {
				return display
			}
		}
		if label := jsonString(fields[key]); label != "" {
			return label
		}
	}
	return jsonString(fields["model"])
}

func (record taskRecord) wire() taskTranscriptTask {
	return taskTranscriptTask{
		TaskID: record.TaskID, Name: record.Name, Status: record.Status, TaskSummary: record.TaskSummary,
		AgentType: record.AgentType, Category: record.Category, Model: record.Model,
		CreatedAt: record.CreatedAt, StartedAt: record.StartedAt, UpdatedAt: record.UpdatedAt,
		ErrorMessage: record.ErrorMessage, Depth: record.Depth,
	}
}

func readTaskRecord(ctx context.Context, scope session.AgentDirScope, taskID string) (taskRecord, error) {
	root, err := openTaskStore(scope)
	if errors.Is(err, errTaskStoreAbsent) {
		return taskRecord{}, errTaskNotInChat
	}
	if err != nil {
		return taskRecord{}, err
	}
	defer root.Close()
	data, err := readTaskFile(ctx, root, taskID+".json")
	if err != nil {
		return taskRecord{}, err
	}
	record, ok := parseTaskRecord(data)
	if !ok || record.TaskID != taskID {
		return taskRecord{}, errTaskNotInChat
	}
	return record, nil
}

// taskLineage proves the task descends from the chat and returns its task
// ancestors, outermost first. A direct child of the chat has none; a nested
// task must reach the chat through records of the same store whose
// child_session_id is the next record's parent_session_id.
func taskLineage(ctx context.Context, scope session.AgentDirScope, record taskRecord) ([]taskLineageItem, error) {
	chatSession := scope.DurableSessionID
	lineage := []taskLineageItem{}
	if record.ParentSessionID == chatSession {
		return lineage, nil
	}
	if record.RootSessionID != chatSession || record.ParentSessionID == "" {
		return nil, errTaskNotInChat
	}
	byChild := make(map[string]taskRecord)
	err := forEachTaskFile(ctx, scope, func(data []byte) {
		candidate, ok := parseTaskRecord(data)
		if ok && candidate.ChildSessionID != "" && (candidate.RootSessionID == chatSession || candidate.ParentSessionID == chatSession) {
			byChild[candidate.ChildSessionID] = candidate
		}
	})
	if err != nil {
		return nil, err
	}
	current := record
	for range taskLineageMaxDepth {
		parent, ok := byChild[current.ParentSessionID]
		if !ok {
			return nil, errTaskNotInChat
		}
		lineage = append([]taskLineageItem{{TaskID: parent.TaskID, Name: parent.Name, TaskSummary: parent.TaskSummary}}, lineage...)
		if parent.ParentSessionID == chatSession {
			return lineage, nil
		}
		current = parent
	}
	return nil, errTaskNotInChat
}

// childSessionName maps the record's session path onto a local name inside
// the task's own children/<taskId> directory. The record is engine-written
// data, so it only selects a file beneath that directory: an absolute path
// elsewhere, or one that climbs out, is refused.
func childSessionName(sessionPath, taskID string) (string, bool) {
	if sessionPath == "" || !filepath.IsAbs(sessionPath) {
		return "", false
	}
	sep := string(filepath.Separator)
	marker := sep + "children" + sep + taskID + sep
	cleaned := filepath.Clean(sessionPath)
	at := strings.LastIndex(cleaned, marker)
	if at < 0 {
		return "", false
	}
	name := cleaned[at+len(marker):]
	if !filepath.IsLocal(name) || filepath.Ext(name) != ".jsonl" {
		return "", false
	}
	return name, true
}

type taskTranscriptRead struct {
	sessionID       string
	mode            string
	entries         []json.RawMessage
	historyComplete bool
}

// readTaskTranscript reads the child's session file beneath the pinned
// children/<taskId> root. A task that has not written its transcript yet
// answers an empty, complete tail.
func readTaskTranscript(ctx context.Context, scope session.AgentDirScope, record taskRecord, query transcriptQuery) (taskTranscriptRead, error) {
	empty := taskTranscriptRead{sessionID: record.ChildSessionID, mode: "tail", entries: []json.RawMessage{}, historyComplete: true}
	if record.SessionPath == "" {
		return empty, nil
	}
	name, ok := childSessionName(record.SessionPath, record.TaskID)
	if !ok {
		return taskTranscriptRead{}, errTaskNotInChat
	}
	root, err := session.OpenActivityDirectory(scope, "children", record.TaskID)
	if errors.Is(err, session.ErrActivityStoreAbsent) {
		return empty, nil
	}
	if err != nil {
		return taskTranscriptRead{}, errTaskStoreInaccessible
	}
	defer root.Close()
	// Refuse anything but a regular file before opening it: a FIFO would
	// block the open, and a directory is never a transcript.
	info, err := root.Lstat(name)
	if errors.Is(err, os.ErrNotExist) {
		return empty, nil
	}
	if err != nil || !info.Mode().IsRegular() {
		return taskTranscriptRead{}, errTaskNotInChat
	}

	release, ok := acquireHistoryReadSlot(ctx)
	if !ok {
		return taskTranscriptRead{}, errHistoryBusy
	}
	defer release()
	options := coldhistory.Options{Root: root}
	read := taskTranscriptRead{entries: []json.RawMessage{}}
	var metadata coldhistory.Metadata
	if query.before != "" {
		var page coldhistory.BeforePage
		metadata, page, err = coldhistory.StreamBefore(ctx, name, options, query.before, historyDefaultLimit)
		if page.Entries != nil {
			read.entries = page.Entries
		}
		read.mode, read.historyComplete = "before", page.HistoryComplete
	} else {
		options.SkipWarm, options.TailBytes = true, taskTranscriptTailBytes
		if query.first != "" && query.last != "" {
			options.Resume = &coldhistory.ResumeCursor{
				SessionID: record.ChildSessionID, FirstEntryID: query.first, LastEntryID: query.last, HistoryComplete: query.complete,
			}
		}
		first := true
		metadata, err = coldhistory.StreamTailFirst(ctx, name, options, taskTranscriptTailEntries, 0, func(meta coldhistory.Metadata, page coldhistory.Page) error {
			if first {
				read.historyComplete = page.Start == 0
				first = false
			}
			read.entries = append(read.entries, page.Entries...)
			return ctx.Err()
		})
		read.mode = "tail"
		if metadata.Resume != nil {
			read.mode, read.historyComplete = "delta", query.complete
		}
	}
	if errors.Is(err, os.ErrNotExist) {
		return empty, nil
	}
	if err != nil {
		return taskTranscriptRead{}, err
	}
	if record.ChildSessionID != "" && metadata.Header.ID != record.ChildSessionID {
		return taskTranscriptRead{}, errTaskNotInChat
	}
	read.sessionID = metadata.Header.ID
	return read, nil
}

type transcriptQuery struct {
	first, last, before string
	complete            bool
}

// handleGetChatTaskTranscript serves GET
// /api/workspaces/{wsId}/chats/{chatId}/tasks/{taskId}/transcript. The chat
// policy already proved the caller may read the chat; the task must descend
// from that chat's session in the owner's task store. Query: first+last
// (+complete=1) resume after the client's loaded range, before pages older
// entries. Statuses: 200; 404 unknown or foreign task, or an unreadable
// transcript; 409 history_cursor_stale for a before id off the branch; 503
// history_busy.
func (s *Server) handleGetChatTaskTranscript(w http.ResponseWriter, r *http.Request) {
	taskID := r.PathValue("taskId")
	if !taskIDPattern.MatchString(taskID) {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	scope, ok := s.taskChatScope(w, r)
	if !ok {
		return
	}
	if scope.DurableSessionID == "" {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	query := transcriptQuery{
		first:    strings.TrimSpace(r.URL.Query().Get("first")),
		last:     strings.TrimSpace(r.URL.Query().Get("last")),
		before:   strings.TrimSpace(r.URL.Query().Get("before")),
		complete: r.URL.Query().Get("complete") == "1",
	}
	ctx := r.Context()
	record, err := readTaskRecord(ctx, scope, taskID)
	var lineage []taskLineageItem
	if err == nil {
		lineage, err = taskLineage(ctx, scope, record)
	}
	var read taskTranscriptRead
	if err == nil {
		read, err = readTaskTranscript(ctx, scope, record, query)
	}
	if err != nil {
		switch {
		case ctx.Err() != nil:
		case errors.Is(err, errHistoryBusy):
			writeError(w, http.StatusServiceUnavailable, "history_busy")
		case errors.Is(err, coldhistory.ErrEntryNotOnBranch):
			writeError(w, http.StatusConflict, "history_cursor_stale")
		case errors.Is(err, errTaskNotInChat), errors.Is(err, errTaskStoreInaccessible):
			writeError(w, http.StatusNotFound, "not found")
		default:
			s.logger.Error("reading task transcript failed", "chat_id", r.PathValue("chatId"), "task_id", taskID, "err", err)
			writeError(w, http.StatusInternalServerError, "internal server error")
		}
		return
	}
	entries, err := json.Marshal(read.entries)
	if err != nil {
		s.logger.Error("encoding task transcript failed", "task_id", taskID, "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, taskTranscriptResponse{
		Task: record.wire(), Lineage: lineage, SessionID: read.sessionID, Mode: read.mode,
		Entries: entries, HistoryComplete: read.historyComplete,
	})
}
