//go:build runtimeqa

package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	runtime "github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestRuntimePrimaryQA(t *testing.T) {
	// Given: the real Run entry point and the sealed node-1 engine, never a mock.
	root, base, evidence := os.Getenv("WORKSPACE_RUNTIME_QA_ROOT"), os.Getenv("WORKSPACE_RUNTIME_QA_BASE_URL"), os.Getenv("WORKSPACE_RUNTIME_QA_EVIDENCE")
	if root == "" || base == "" || evidence == "" {
		t.Fatal("contained QA environment required")
	}
	engine := os.Getenv("WORKSPACE_RUNTIME_ENGINE_DIR")
	if engine == "" {
		t.Fatal("sealed engine directory required")
	}
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(u.Port())
	if err != nil {
		t.Fatal(err)
	}
	home, agent := filepath.Join(root, "home"), filepath.Join(root, "a")
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		if strings.HasPrefix(key, "OMO_") || strings.HasPrefix(key, "SENPI_") || strings.HasPrefix(key, "PI_") {
			t.Setenv(key, "")
		}
	}
	for key, value := range map[string]string{"HOME": home, "OMO_CODING_AGENT_DIR": agent, "SENPI_CODING_AGENT_DIR": agent, "OMO_RUNTIME": "node", "SENPI_RUNTIME": "node", "OMO_DISABLE_POSTHOG": "1", "CHAT_PI_BINARY": filepath.Join(engine, "bin", "omo.js")} {
		t.Setenv(key, value)
	}
	qaPut(t, filepath.Join(home, "identity"), "durable-home-identity")
	state := filepath.Join(root, "s")
	store, err := cursorstore.Open(filepath.Join(state, "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	sources := map[string]string{}
	before := map[string]map[string]string{}
	for _, kind := range []string{"git", "non-git", "empty", "unborn"} {
		source := filepath.Join(root, "projects", kind)
		sources[kind] = source
		if err := os.MkdirAll(source, 0o700); err != nil {
			t.Fatal(err)
		}
		if kind != "empty" {
			qaPut(t, filepath.Join(source, "working.txt"), "source-working-bytes")
			qaPut(t, filepath.Join(source, ".omo", "omo.json"), `{"task":{"state_dir":"ignored-legacy-state"}}`)
			qaPut(t, filepath.Join(source, ".omo", "skills", "node-five", "SKILL.md"), "---\nname: node-five\ndescription: Runtime QA fixture\n---\nFixture skill.\n")
		}
		if kind == "git" || kind == "unborn" {
			qaGit(t, source, "init", "-q")
		}
		if kind == "git" {
			qaGit(t, source, "add", "working.txt")
			qaGit(t, source, "-c", "user.name=Fixture", "-c", "user.email=fixture@invalid", "commit", "-qm", "source")
			qaPut(t, filepath.Join(source, "working.txt"), "dirty source bytes")
			qaPut(t, filepath.Join(source, "untracked.txt"), "retain untracked")
		}
		if err := store.SaveWorkspace(cursorstore.Workspace{ID: "ws-" + kind, Name: kind, Path: source}); err != nil {
			t.Fatal(err)
		}
		before[kind] = qaSourceHashes(t, source)
	}
	q := &primaryQA{t: t, root: root, base: base, evidence: evidence, agent: agent, cfg: &config.Config{Root: filepath.Join(root, "projects"), StateDir: state, Password: "runtime-qa", Host: u.Hostname(), Port: port}}
	t.Cleanup(func() { q.stop(); qaJSON(t, filepath.Join(evidence, "primary-wire.json"), q.wire) })
	q.start()
	records := map[string]runtime.Record{}
	chats := map[string]cursorstore.Chat{}
	for _, kind := range []string{"git", "non-git", "empty", "unborn"} {
		t.Run(kind, func(t *testing.T) {
			parent := q.t
			q.t = t
			defer func() { q.t = parent }()
			// When: an omitted mode creates and opens a real primary session.
			raw := q.request("POST", "/api/workspaces/ws-"+kind+"/chats", `{}`, http.StatusCreated)
			var created chatResponse
			if err := json.Unmarshal(raw, &created); err != nil {
				t.Fatal(err)
			}
			registered := runtime.New(filepath.Join(state, "workspace-runtimes"), runtime.LocalBackend{})
			record, err := registered.Lookup(created.ID)
			if err != nil {
				t.Fatal(err)
			}
			if record.Status != runtime.Ready || record.Profile.Mode != "isolated" {
				t.Fatalf("registration before open = %+v", record)
			}
			resumed, closeWS := q.open("ws-"+kind, created.ID)
			defer closeWS()
			if resumed {
				t.Fatal("new chat resumed foreign history")
			}
			persisted, err := cursorstore.Open(filepath.Join(state, "state-v2.json"))
			if err != nil {
				t.Fatal(err)
			}
			chat, err := persisted.GetChat(created.ID)
			if err != nil {
				t.Fatal(err)
			}
			// Then: actual native roots and tool execution match the registered profile.
			if chat.CWD != record.CWD() || chat.WorkspaceID != "ws-"+kind || chat.CreatedBy != "local" || filepath.Dir(chat.SessionFile) != record.Profile.DurableSessionDir {
				t.Fatalf("chat identity %+v", chat)
			}
			info, err := os.Stat(chat.SessionFile)
			if err != nil || info.Mode().Perm() != 0o600 {
				t.Fatalf("history initial exposure mode = %v %v", info, err)
			}
			q.exercise(record, chat, home, kind)
			records[kind], chats[kind] = record, chat
			if actual := qaSourceHashes(t, sources[kind]); !reflect.DeepEqual(before[kind], actual) {
				t.Fatalf("source changed: before=%v after=%v", before[kind], actual)
			}
			if _, err := os.Lstat(filepath.Join(chat.CWD, ".omo", "webchat-runtime")); !os.IsNotExist(err) {
				t.Fatalf("managed subtree copied: %v", err)
			}
		})
	}
	raw := q.request("POST", "/api/workspaces/ws-git/chats", `{"mode":"shared"}`, http.StatusCreated)
	var shared chatResponse
	if err := json.Unmarshal(raw, &shared); err != nil {
		t.Fatal(err)
	}
	if shared.Mode != cursorstore.ChatModeShared || shared.WsID != "ws-git" {
		t.Fatalf("shared chat response = %+v", shared)
	}
	persisted, err := cursorstore.Open(filepath.Join(state, "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	sharedChat, err := persisted.GetChat(shared.ID)
	if err != nil || sharedChat.Mode != cursorstore.ChatModeShared {
		t.Fatalf("shared chat persistence = %+v, %v", sharedChat, err)
	}
	q.stop()
	// When: the real server and owned native daemon restart over the same state.
	q.start()
	original := chats["git"]
	resumed, closeWS := q.open(original.WorkspaceID, original.ID)
	closeWS()
	if !resumed {
		t.Fatal("restart lost durable history")
	}
	reopened, err := cursorstore.Open(filepath.Join(state, "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	next, err := reopened.GetChat(original.ID)
	if err != nil {
		t.Fatal(err)
	}
	if next.DurableSessionID != original.DurableSessionID || next.SessionFile != original.SessionFile || next.CWD != original.CWD {
		t.Fatalf("restart identity changed: %+v -> %+v", original, next)
	}
	registered := runtime.New(filepath.Join(state, "workspace-runtimes"), runtime.LocalBackend{})
	record, err := registered.Lookup(original.ID)
	if err != nil || record != records["git"] {
		t.Fatalf("registry changed: %+v %v", record, err)
	}
	if bytes, err := os.ReadFile(filepath.Join(home, "identity")); err != nil || string(bytes) != "durable-home-identity" {
		t.Fatalf("HOME identity changed: %s %v", bytes, err)
	}
	qaJSON(t, filepath.Join(evidence, "primary-records.json"), records)
	qaJSON(t, filepath.Join(evidence, "primary-source-before.json"), before)
	after := map[string]map[string]string{}
	for kind, source := range sources {
		after[kind] = qaSourceHashes(t, source)
	}
	qaJSON(t, filepath.Join(evidence, "primary-source-after.json"), after)
	q.stop()
}
