package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type taskActivityBody struct {
	Task struct {
		TaskID string `json:"task_id"`
	} `json:"task"`
	Todo []struct {
		Name  string `json:"name"`
		Tasks []struct {
			Content string `json:"content"`
			Status  string `json:"status"`
		} `json:"tasks"`
	} `json:"todo"`
	Children struct {
		ParentSessionID string `json:"parent_session_id"`
		Tasks           []struct {
			TaskID string `json:"task_id"`
		} `json:"tasks"`
	} `json:"children"`
	Processes struct {
		Owners []struct {
			SessionID string `json:"sessionId"`
			TaskID    string `json:"taskId"`
			Processes []struct {
				ID      string `json:"id"`
				Kind    string `json:"kind"`
				Status  string `json:"status"`
				Command string `json:"command"`
			} `json:"processes"`
		} `json:"owners"`
	} `json:"processes"`
}

func writeSessionLines(t *testing.T, path string, lines ...string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(strings.Join(lines, "\n")+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
}

func getTaskActivity(t *testing.T, f taskHTTPFixture, taskID string) (int, taskActivityBody) {
	t.Helper()
	rec := f.get(t, f.path+"/"+taskID+"/activity")
	var body taskActivityBody
	if rec.Code == http.StatusOK {
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
	}
	return rec.Code, body
}

func TestTaskActivityReadsTodoProcessesAndChildren(t *testing.T) {
	f := newTaskHTTPFixture(t)
	writeSessionLines(t, f.childSessionFile("st_a"),
		`{"type":"session","id":"child-a","version":3,"timestamp":"2026-12-10T00:00:00Z","cwd":"/tmp"}`,
		`{"type":"custom","customType":"senpi.todo-state","id":"t1","parentId":null,"data":{"schema":"v2","phases":[{"name":"Old","tasks":[]}]}}`,
		`{"type":"custom","customType":"work-custody","id":"c1","parentId":"t1","data":{"source":"terminal-monitors","kind":"background","items":[{"id":"mon_1","description":"watch build","startedAtMs":1000}]}}`,
		`{"type":"custom","customType":"work-custody","id":"c2","parentId":"c1","data":{"source":"terminal-background-sessions","kind":"background","items":[{"id":"bash_1","description":"go test","startedAtMs":2000},{"id":"bash_2","description":"npx vitest run","startedAtMs":3000}]}}`,
		`{"type":"custom","customType":"work-custody","id":"c3","parentId":"c2","data":{"source":"senpi-task","kind":"children","items":[{"id":"st_b","description":"not a process"}]}}`,
		`{"type":"custom","customType":"work-custody","id":"c4","parentId":"c3","data":{"source":"terminal-background-sessions","kind":"background","items":[{"id":"bash_2","description":"npx vitest run","startedAtMs":3000}]}}`,
		`{"type":"custom","customType":"senpi.todo-state","id":"t2","parentId":"c4","data":{"schema":"v2","phases":[{"name":"Work","tasks":[{"content":"Trace panel","status":"in_progress"}]}]}}`,
	)
	f.writeTask(t, "st_a", "parent", "parent", "child-a", "")
	f.writeTask(t, "st_b", "child-a", "parent", "child-b", "")
	f.writeTask(t, "st_other", "parent", "parent", "child-other", "")

	code, body := getTaskActivity(t, f, "st_a")
	if code != http.StatusOK || body.Task.TaskID != "st_a" {
		t.Fatalf("status=%d task=%+v", code, body.Task)
	}
	if len(body.Todo) != 1 || body.Todo[0].Name != "Work" || len(body.Todo[0].Tasks) != 1 || body.Todo[0].Tasks[0].Status != "in_progress" {
		t.Fatalf("todo = %+v, want the latest todo state", body.Todo)
	}
	if body.Children.ParentSessionID != "child-a" || len(body.Children.Tasks) != 1 || body.Children.Tasks[0].TaskID != "st_b" {
		t.Fatalf("children = %+v, want only the task st_a spawned", body.Children)
	}
	if len(body.Processes.Owners) != 1 || body.Processes.Owners[0].SessionID != "child-a" || body.Processes.Owners[0].TaskID != "st_a" {
		t.Fatalf("owners = %+v", body.Processes.Owners)
	}
	got := []string{}
	for _, process := range body.Processes.Owners[0].Processes {
		got = append(got, process.ID+":"+process.Kind+":"+process.Status+":"+process.Command)
	}
	if fmt.Sprint(got) != "[mon_1:monitor:running:watch build bash_2:shell:running:npx vitest run]" {
		t.Fatalf("processes = %v, want the last custody list per source", got)
	}
}

func TestTaskActivityNestedTaskWithoutSessionAndForeignTask(t *testing.T) {
	f := newTaskHTTPFixture(t)
	f.writeTask(t, "st_a", "parent", "parent", "child-a", "")
	f.writeTask(t, "st_b", "child-a", "parent", "child-b", "")
	f.writeTask(t, "st_foreign", "elsewhere", "elsewhere", "child-x", "")

	code, body := getTaskActivity(t, f, "st_b")
	if code != http.StatusOK || body.Todo != nil || len(body.Children.Tasks) != 0 {
		t.Fatalf("nested task: status=%d body=%+v", code, body)
	}
	if len(body.Processes.Owners) != 1 || len(body.Processes.Owners[0].Processes) != 0 {
		t.Fatalf("nested task owners = %+v", body.Processes.Owners)
	}
	if code, _ := getTaskActivity(t, f, "st_foreign"); code != http.StatusNotFound {
		t.Fatalf("foreign task status=%d want 404", code)
	}
}
