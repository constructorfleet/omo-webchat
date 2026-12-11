package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type taskTranscriptBody struct {
	Task struct {
		TaskID string `json:"task_id"`
		Name   string `json:"name"`
		Status string `json:"status"`
		Model  string `json:"model"`
	} `json:"task"`
	Lineage []struct {
		TaskID string `json:"task_id"`
		Name   string `json:"name"`
	} `json:"lineage"`
	SessionID       string            `json:"sessionId"`
	Mode            string            `json:"mode"`
	Entries         []json.RawMessage `json:"entries"`
	HistoryComplete bool              `json:"historyComplete"`
}

func (f taskHTTPFixture) transcriptPath(taskID string, query url.Values) string {
	path := f.path + "/" + taskID + "/transcript"
	if len(query) > 0 {
		path += "?" + query.Encode()
	}
	return path
}

func (f taskHTTPFixture) childSessionFile(taskID string) string {
	return filepath.Join(filepath.Dir(f.dir), "children", taskID, "sessions", taskID, "2026-12-10T00-00-00.000Z_x.jsonl")
}

func writeChildSession(t *testing.T, path, sessionID string, ids ...string) {
	t.Helper()
	lines := []string{fmt.Sprintf(`{"type":"session","id":%q,"version":3,"timestamp":"2026-12-10T00:00:00Z","cwd":"/tmp"}`, sessionID)}
	parent := "null"
	for _, id := range ids {
		lines = append(lines, fmt.Sprintf(`{"type":"message","id":%q,"parentId":%s,"message":{"role":"assistant","content":[{"type":"text","text":%q}]}}`, id, parent, "text "+id))
		parent = fmt.Sprintf("%q", id)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
}

func (f taskHTTPFixture) writeTask(t *testing.T, taskID, parent, root, child, sessionPath string) {
	t.Helper()
	record := map[string]any{
		"task_id": taskID, "status": "running", "name": "Task " + taskID, "parent_session_id": parent,
		"root_session_id": root, "child_session_id": child, "category": "deep",
		"effective_model": map[string]any{"display": "anthropic/claude", "provider": "anthropic"}, "model": "fallback/model",
	}
	if sessionPath != "" {
		record["host_session"] = map[string]any{"session_path": sessionPath, "routing_id": "rpc-9"}
	}
	writeTaskStoreJSON(t, filepath.Join(f.dir, taskID+".json"), record)
}

func decodeTaskTranscript(t *testing.T, f taskHTTPFixture, path string) taskTranscriptBody {
	t.Helper()
	rec := f.get(t, path)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET %s status=%d body=%s", path, rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("Cache-Control=%q want no-store", rec.Header().Get("Cache-Control"))
	}
	var body taskTranscriptBody
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	return body
}

func entryIDs(t *testing.T, entries []json.RawMessage) []string {
	t.Helper()
	ids := make([]string, 0, len(entries))
	for _, raw := range entries {
		var entry struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(raw, &entry); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, entry.ID)
	}
	return ids
}

func TestTaskTranscriptTailThenDeltaForDirectChild(t *testing.T) {
	f := newTaskHTTPFixture(t)
	session := f.childSessionFile("st_a")
	writeChildSession(t, session, "child-a", "e1", "e2")
	f.writeTask(t, "st_a", "parent", "parent", "child-a", session)

	tail := decodeTaskTranscript(t, f, f.transcriptPath("st_a", nil))
	if tail.Mode != "tail" || !tail.HistoryComplete || tail.SessionID != "child-a" {
		t.Fatalf("tail envelope = %+v", tail)
	}
	if got := entryIDs(t, tail.Entries); fmt.Sprint(got) != "[e1 e2]" {
		t.Fatalf("tail entries = %v", got)
	}
	if tail.Task.TaskID != "st_a" || tail.Task.Status != "running" || tail.Task.Model != "anthropic/claude" || len(tail.Lineage) != 0 {
		t.Fatalf("task header = %+v lineage=%+v", tail.Task, tail.Lineage)
	}

	writeChildSession(t, session, "child-a", "e1", "e2", "e3")
	delta := decodeTaskTranscript(t, f, f.transcriptPath("st_a", url.Values{"first": {"e1"}, "last": {"e2"}, "complete": {"1"}}))
	if delta.Mode != "delta" || !delta.HistoryComplete {
		t.Fatalf("delta envelope = %+v", delta)
	}
	if got := entryIDs(t, delta.Entries); fmt.Sprint(got) != "[e3]" {
		t.Fatalf("delta entries = %v, want only the appended entry", got)
	}

	unknownCursor := decodeTaskTranscript(t, f, f.transcriptPath("st_a", url.Values{"first": {"gone"}, "last": {"gone"}}))
	if unknownCursor.Mode != "tail" || fmt.Sprint(entryIDs(t, unknownCursor.Entries)) != "[e1 e2 e3]" {
		t.Fatalf("a cursor off the branch must answer a replacing tail, got %+v", unknownCursor)
	}

	older := decodeTaskTranscript(t, f, f.transcriptPath("st_a", url.Values{"before": {"e3"}}))
	if older.Mode != "before" || !older.HistoryComplete || fmt.Sprint(entryIDs(t, older.Entries)) != "[e1 e2]" {
		t.Fatalf("before page = %+v", older)
	}
}

func TestTaskTranscriptNestedTaskCarriesLineage(t *testing.T) {
	f := newTaskHTTPFixture(t)
	f.writeTask(t, "st_a", "parent", "parent", "child-a", "")
	nested := f.childSessionFile("st_b")
	writeChildSession(t, nested, "child-b", "n1")
	f.writeTask(t, "st_b", "child-a", "parent", "child-b", nested)

	body := decodeTaskTranscript(t, f, f.transcriptPath("st_b", nil))
	if len(body.Lineage) != 1 || body.Lineage[0].TaskID != "st_a" || body.Lineage[0].Name != "Task st_a" {
		t.Fatalf("lineage = %+v, want [st_a]", body.Lineage)
	}
	if fmt.Sprint(entryIDs(t, body.Entries)) != "[n1]" {
		t.Fatalf("nested entries = %v", entryIDs(t, body.Entries))
	}
}

func TestTaskTranscriptPendingTaskAnswersEmptyTail(t *testing.T) {
	f := newTaskHTTPFixture(t)
	f.writeTask(t, "st_p", "parent", "parent", "", "")
	body := decodeTaskTranscript(t, f, f.transcriptPath("st_p", nil))
	if body.Mode != "tail" || !body.HistoryComplete || len(body.Entries) != 0 || body.Entries == nil {
		t.Fatalf("pending transcript = %+v", body)
	}
}

func TestTaskTranscriptFindsCanonicalSessionWithoutRecordedPath(t *testing.T) {
	f := newTaskHTTPFixture(t)
	session := f.childSessionFile("st_discovered")
	writeChildSession(t, session, "child-discovered", "e1")
	f.writeTask(t, "st_discovered", "parent", "parent", "", "")

	body := decodeTaskTranscript(t, f, f.transcriptPath("st_discovered", nil))
	if body.SessionID != "child-discovered" || fmt.Sprint(entryIDs(t, body.Entries)) != "[e1]" {
		t.Fatalf("discovered transcript = %+v", body)
	}
}

func TestTaskTranscriptCombinesResumedSessionFiles(t *testing.T) {
	f := newTaskHTTPFixture(t)
	first := f.childSessionFile("st_resumed")
	second := filepath.Join(filepath.Dir(first), "2026-12-10T01-00-00.000Z_y.jsonl")
	writeChildSession(t, first, "child-first", "e1")
	writeChildSession(t, second, "child-second", "e2")
	f.writeTask(t, "st_resumed", "parent", "parent", "", "")

	body := decodeTaskTranscript(t, f, f.transcriptPath("st_resumed", nil))
	if body.SessionID != "child-second" || fmt.Sprint(entryIDs(t, body.Entries)) != "[e1 e2]" {
		t.Fatalf("resumed transcript = %+v", body)
	}
}

func TestTaskTranscriptRefusesForeignAndEscapingTasks(t *testing.T) {
	f := newTaskHTTPFixture(t)
	outside := filepath.Join(f.ws.Path, "outside.jsonl")
	writeChildSession(t, outside, "secret", "s1")

	f.writeTask(t, "st_foreign", "other-chat", "other-chat", "child-f", f.childSessionFile("st_foreign"))
	writeChildSession(t, f.childSessionFile("st_foreign"), "child-f", "f1")
	f.writeTask(t, "st_orphan", "missing-parent", "parent", "child-o", "")
	f.writeTask(t, "st_escape", "parent", "parent", "secret", outside)
	climbing := filepath.Join(filepath.Dir(f.dir), "children", "st_climb", "..", "..", "..", "..", "outside.jsonl")
	f.writeTask(t, "st_climb", "parent", "parent", "secret", climbing)

	link := f.childSessionFile("st_link")
	if err := os.MkdirAll(filepath.Dir(link), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, link); err != nil {
		t.Fatal(err)
	}
	f.writeTask(t, "st_link", "parent", "parent", "secret", link)

	mismatch := f.childSessionFile("st_swap")
	writeChildSession(t, mismatch, "someone-else", "x1")
	f.writeTask(t, "st_swap", "parent", "parent", "child-swap", mismatch)

	for _, taskID := range []string{"st_foreign", "st_orphan", "st_escape", "st_climb", "st_link", "st_swap", "st_absent", "bad.id"} {
		assertJSONNotFound(t, f.get(t, f.transcriptPath(taskID, nil)))
	}
}
