//go:build runtimeqa

package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	runtime "github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func (q *primaryQA) exercise(record runtime.Record, chat cursorstore.Chat, home, kind string) {
	q.t.Helper()
	call, closeRPC := q.rpc()
	defer closeRPC()
	opened := call(map[string]any{"type": "open_session", "cwd": chat.CWD, "sessionPath": chat.SessionFile, "workspaceRuntime": record.Profile})
	route, ok := opened["sessionId"].(string)
	if !ok {
		q.t.Fatalf("native route=%v", opened)
	}
	raw, err := json.Marshal(opened["workspaceRuntime"])
	if err != nil {
		q.t.Fatal(err)
	}
	var actual runtime.Profile
	if err := json.Unmarshal(raw, &actual); err != nil || actual != record.Profile {
		q.t.Fatalf("resolved roots=%s %v", raw, err)
	}
	commands := call(map[string]any{"type": "get_commands", "sessionId": route})
	if kind != "empty" {
		found := false
		if entries, ok := commands["commands"].([]any); ok {
			for _, entry := range entries {
				if command, ok := entry.(map[string]any); ok && command["name"] == "skill:node-five" {
					found = true
				}
			}
		}
		if !found {
			q.t.Fatalf("project skill unavailable: %v", commands)
		}
	}
	identity, _ := json.Marshal(chat.DurableSessionID)
	program := `const fs=require('node:fs'),p=require('node:path');const e=process.env;const roots={home:e.HOME,cwd:process.cwd(),workspace:e.OMO_WORKSPACE_ROOT,tmp:e.TMPDIR,evidence:e.OMO_EVIDENCE_ROOT,scripts:e.OMO_SCRIPT_ROOT,state:e.OMO_TASK_STATE_ROOT};for(const k of ['tmp','evidence','scripts'])fs.writeFileSync(p.join(roots[k],'actual-'+k),'private');fs.writeFileSync('working.txt','private edit');fs.mkdirSync(p.join(roots.state,'tasks'),{recursive:true});fs.writeFileSync(p.join(roots.state,'tasks','primary.json'),JSON.stringify({task_id:'primary-task',status:'completed',parent_session_id:` + string(identity) + `}));fs.mkdirSync(p.join(roots.state,'goal'),{recursive:true});fs.writeFileSync(p.join(roots.state,'goal',` + string(identity) + `+'.json'),JSON.stringify({version:1,goal:{threadId:` + string(identity) + `,objective:'QA objective',status:'active'}}));console.log(JSON.stringify(roots));`
	result := call(map[string]any{"type": "bash", "sessionId": route, "command": "node -e " + strconv.Quote(program)})
	if result["exitCode"] != float64(0) {
		q.t.Fatalf("native tool = %v", result)
	}
	output, ok := result["output"].(string)
	if !ok {
		q.t.Fatalf("native tool output = %v", result)
	}
	var roots map[string]string
	if err := json.Unmarshal([]byte(strings.TrimSpace(output)), &roots); err != nil {
		q.t.Fatal(err)
	}
	expected := map[string]string{"home": home, "cwd": chat.CWD, "workspace": record.Profile.WorkspaceRoot, "tmp": filepath.Join(record.Profile.ArtifactRoot, "tmp"), "evidence": filepath.Join(record.Profile.ArtifactRoot, "evidence"), "scripts": filepath.Join(record.Profile.ArtifactRoot, "scripts"), "state": record.Profile.TaskStateRoot}
	for key, want := range expected {
		if roots[key] != want {
			q.t.Fatalf("native %s=%q want=%q", key, roots[key], want)
		}
	}
	prefix := "/api/workspaces/" + chat.WorkspaceID + "/chats/" + chat.ID
	body := q.request("GET", prefix+"/files/read?path=working.txt", "", http.StatusOK)
	if !strings.Contains(string(body), "private edit") {
		q.t.Fatalf("private file surface=%s", body)
	}
	tasks := q.request("GET", prefix+"/tasks", "", http.StatusOK)
	if !strings.Contains(string(tasks), `"primary-task"`) {
		q.t.Fatalf("task scope=%s", tasks)
	}
	goal := q.request("GET", prefix+"/goal", "", http.StatusOK)
	var projected struct {
		Goal struct {
			Status string `json:"status"`
		} `json:"goal"`
	}
	if err := json.Unmarshal(goal, &projected); err != nil || projected.Goal.Status != "active" {
		q.t.Fatalf("goal scope=%s %v", goal, err)
	}
	call(map[string]any{"type": "close_session", "sessionId": route})
}

func qaPut(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func qaJSON(t *testing.T, path string, value any) {
	t.Helper()
	raw, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	qaPut(t, path, string(raw)+"\n")
}

func qaGit(t *testing.T, path string, args ...string) string {
	t.Helper()
	cmd := exec.CommandContext(t.Context(), "git", append([]string{"-C", path}, args...)...)
	raw, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v %s", args, err, raw)
	}
	return string(raw)
}

func qaSourceHashes(t *testing.T, root string) map[string]string {
	t.Helper()
	result := map[string]string{}
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		if privproto.PrivatePath(rel) {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if entry.IsDir() || filepath.ToSlash(rel) == ".git/info/exclude" {
			return nil
		}
		raw, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(raw)
		result[filepath.ToSlash(rel)] = hex.EncodeToString(sum[:])
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return result
}
