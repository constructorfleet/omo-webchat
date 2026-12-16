package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/coldhistory"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

// custodyProcessKinds maps the work-custody sources that list a session's
// live background shells and monitors onto the process kinds the run panel
// shows. Other custody sources (task children, deliveries) are not processes.
var custodyProcessKinds = map[string]string{
	"terminal-background-sessions": "shell",
	"terminal-monitors":            "monitor",
}

// taskActivityResponse is one subagent's run-panel scope, read from the
// chat owner's task store: the agents it spawned, and the todo list and
// processes its own transcript last recorded. Todo is null when the
// transcript holds no todo state.
type taskActivityResponse struct {
	Task      taskTranscriptTask      `json:"task"`
	Todo      []session.TodoPhase     `json:"todo"`
	Children  chatTasksResponse       `json:"children"`
	Processes session.ProcessSnapshot `json:"processes"`
}

// custodyFold keeps the newest work-custody item list per process source.
// Each such entry lists every process live at that point, so the last one
// wins and an empty list means all of them ended.
type custodyFold struct {
	latest map[string][]custodyItem
}

type custodyItem struct {
	ID          string `json:"id"`
	Description string `json:"description"`
	StartedAtMs *int64 `json:"startedAtMs"`
}

func (f *custodyFold) consume(page coldhistory.Page) {
	for _, raw := range page.Entries {
		var entry struct {
			Type       string `json:"type"`
			CustomType string `json:"customType"`
			Data       struct {
				Source string          `json:"source"`
				Items  json.RawMessage `json:"items"`
			} `json:"data"`
		}
		if json.Unmarshal(raw, &entry) != nil || entry.Type != "custom" || entry.CustomType != "work-custody" {
			continue
		}
		if _, ok := custodyProcessKinds[entry.Data.Source]; !ok {
			continue
		}
		var items []custodyItem
		if len(entry.Data.Items) > 0 && json.Unmarshal(entry.Data.Items, &items) != nil {
			continue
		}
		if f.latest == nil {
			f.latest = make(map[string][]custodyItem)
		}
		f.latest[entry.Data.Source] = items
	}
}

// processes reports the listed processes as running while the task runs.
// A finished task's harness stopped whatever it still listed.
func (f *custodyFold) processes(taskRunning bool) []session.Process {
	status := "terminated"
	if taskRunning {
		status = "running"
	}
	out := []session.Process{}
	for _, source := range []string{"terminal-monitors", "terminal-background-sessions"} {
		for _, item := range f.latest[source] {
			if item.ID == "" {
				continue
			}
			out = append(out, session.Process{
				ID: item.ID, Kind: custodyProcessKinds[source], Status: status,
				Command: clipTaskText(item.Description), StartedAtMs: item.StartedAtMs,
			})
		}
	}
	return out
}

// readTaskSessionActivity folds the task's own session files, oldest first,
// into its latest todo state and its process list. A task without a saved
// child session has neither.
func readTaskSessionActivity(ctx context.Context, scope session.AgentDirScope, record taskRecord) ([]session.TodoPhase, []session.Process, error) {
	var custody custodyFold
	running := record.Status == "running"
	root, err := session.OpenActivityDirectory(scope, "children", record.TaskID)
	if errors.Is(err, session.ErrActivityStoreAbsent) {
		return nil, custody.processes(running), nil
	}
	if err != nil {
		return nil, nil, errTaskStoreInaccessible
	}
	defer root.Close()
	names, err := taskSessionNames(root, record)
	if err != nil {
		return nil, nil, err
	}
	release, ok := acquireHistoryReadSlot(ctx)
	if !ok {
		return nil, nil, errHistoryBusy
	}
	defer release()
	var todo session.TodoFold
	for _, name := range names {
		_, err := coldhistory.Stream(ctx, name, coldhistory.Options{Root: root}, func(metadata coldhistory.Metadata, page coldhistory.Page) error {
			custody.consume(page)
			if err := todo.Consume(metadata, page); err != nil {
				return err
			}
			return ctx.Err()
		})
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
	}
	// An unreadable todo carrier leaves the list unknown, never the whole
	// scope: children and processes still answer.
	projection, err := todo.Finish("")
	if err != nil {
		return nil, custody.processes(running), nil
	}
	return projection.Phases, custody.processes(running), nil
}

// handleGetChatTaskActivity serves GET
// /api/workspaces/{wsId}/chats/{chatId}/tasks/{taskId}/activity: the run
// panel's view of one subagent. The task must descend from the chat, as for
// its transcript. Statuses: 200; 404 unknown or foreign task; 503
// history_busy.
func (s *Server) handleGetChatTaskActivity(w http.ResponseWriter, r *http.Request) {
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
	ctx := r.Context()
	record, err := readTaskRecord(ctx, scope, taskID)
	if err == nil {
		_, err = taskLineage(ctx, scope, record)
	}
	var children []chatTaskRow
	if err == nil {
		children, err = readChatTaskRows(ctx, scope, record.ChildSessionID)
	}
	var todo []session.TodoPhase
	var processes []session.Process
	if err == nil {
		todo, processes, err = readTaskSessionActivity(ctx, scope, record)
	}
	if err != nil {
		switch {
		case ctx.Err() != nil:
		case errors.Is(err, errHistoryBusy):
			writeError(w, http.StatusServiceUnavailable, "history_busy")
		case errors.Is(err, errTaskNotInChat), errors.Is(err, errTaskStoreInaccessible):
			writeError(w, http.StatusNotFound, "not found")
		default:
			s.logger.Error("reading task activity failed", "chat_id", r.PathValue("chatId"), "task_id", taskID, "err", err)
			writeError(w, http.StatusInternalServerError, "internal server error")
		}
		return
	}
	owners := []session.ProcessOwner{}
	if record.ChildSessionID != "" {
		owners = append(owners, session.ProcessOwner{
			SessionID: record.ChildSessionID, ParentSessionID: record.ParentSessionID,
			TaskID: record.TaskID, Depth: max(record.Depth, 1), Processes: processes,
		})
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, taskActivityResponse{
		Task:      record.wire(),
		Todo:      todo,
		Children:  chatTasksResponse{ParentSessionID: record.ChildSessionID, Tasks: children},
		Processes: session.ProcessSnapshot{At: time.Now().UnixMilli(), Owners: owners},
	})
}
