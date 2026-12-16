//go:build runtimeqa

package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

func TestRuntimeSharedChatQA(t *testing.T) {
	root, base, evidence := os.Getenv("WORKSPACE_RUNTIME_QA_ROOT"), os.Getenv("WORKSPACE_RUNTIME_QA_BASE_URL"), os.Getenv("WORKSPACE_RUNTIME_QA_EVIDENCE")
	engine := os.Getenv("WORKSPACE_RUNTIME_ENGINE_DIR")
	if root == "" || base == "" || evidence == "" || engine == "" {
		t.Fatal("contained shared-chat QA environment required")
	}
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(u.Port())
	if err != nil {
		t.Fatal(err)
	}
	home, agent := filepath.Join(root, "home"), filepath.Join(root, "agent")
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		if strings.HasPrefix(key, "OMO_") || strings.HasPrefix(key, "SENPI_") || strings.HasPrefix(key, "PI_") {
			t.Setenv(key, "")
		}
	}
	for key, value := range map[string]string{
		"HOME": home, "OMO_CODING_AGENT_DIR": agent, "SENPI_CODING_AGENT_DIR": agent,
		"OMO_RUNTIME": "node", "SENPI_RUNTIME": "node", "OMO_DISABLE_POSTHOG": "1",
		"CHAT_PI_BINARY": filepath.Join(engine, "bin", "omo.js"),
	} {
		t.Setenv(key, value)
	}
	qaPut(t, filepath.Join(home, "identity"), "durable-home-identity")
	state := filepath.Join(root, "state")
	store, err := cursorstore.Open(filepath.Join(state, "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	workspace := filepath.Join(root, "projects", "shared")
	if err := os.MkdirAll(workspace, 0o700); err != nil {
		t.Fatal(err)
	}
	qaPut(t, filepath.Join(workspace, "shared.txt"), "shared-project-control")
	if err := store.SaveWorkspace(cursorstore.Workspace{ID: "ws-shared", Name: "shared", Path: workspace}); err != nil {
		t.Fatal(err)
	}
	q := &primaryQA{
		t: t, root: root, base: base, evidence: evidence, agent: agent,
		cfg: &config.Config{Root: filepath.Join(root, "projects"), StateDir: state, Password: "runtime-qa", Host: u.Hostname(), Port: port},
	}
	t.Cleanup(func() { q.stop(); qaJSON(t, filepath.Join(evidence, "shared-chat-wire.json"), q.wire) })
	q.start()
	raw := q.request("POST", "/api/workspaces/ws-shared/chats", `{"mode":"shared"}`, http.StatusCreated)
	var created chatResponse
	if err := json.Unmarshal(raw, &created); err != nil {
		t.Fatal(err)
	}
	resumed, closeWS := q.open("ws-shared", created.ID)
	closed := false
	closeSocket := func() {
		if !closed {
			closeWS()
			closed = true
		}
	}
	t.Cleanup(closeSocket)
	if resumed {
		t.Fatal("new shared chat resumed foreign native history")
	}
	var controllerReady bool
	for _, item := range q.wire {
		record, ok := item.(map[string]any)
		if !ok || record["surface"] != "ws" || record["direction"] != "received" {
			continue
		}
		rawFrame, err := json.Marshal(record["frame"])
		if err != nil {
			t.Fatal(err)
		}
		var frame struct {
			Type        string `json:"type"`
			Shared      bool   `json:"shared"`
			Controller  bool   `json:"controller"`
			PiSessionID string `json:"piSessionId"`
		}
		if err := json.Unmarshal(rawFrame, &frame); err != nil {
			t.Fatal(err)
		}
		if frame.Type == "ready" && frame.PiSessionID != "" {
			controllerReady = true
			break
		}
	}
	if !controllerReady {
		t.Fatal("sealed engine did not open the shared chat as its initial actor controller")
	}
	persisted, err := cursorstore.Open(filepath.Join(state, "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	chat, err := persisted.GetChat(created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if chat.Mode != cursorstore.ChatModeShared || chat.CWD != workspace || chat.WorkspaceID != "ws-shared" {
		t.Fatalf("shared chat identity = %+v", chat)
	}
	if bytes, err := os.ReadFile(filepath.Join(workspace, "shared.txt")); err != nil || string(bytes) != "shared-project-control" {
		t.Fatalf("shared project file changed: %q %v", bytes, err)
	}
	if bytes, err := os.ReadFile(filepath.Join(home, "identity")); err != nil || string(bytes) != "durable-home-identity" {
		t.Fatalf("durable HOME changed: %q %v", bytes, err)
	}
	closeSocket()
	q.stop()
	qaJSON(t, filepath.Join(evidence, "shared-chat.json"), map[string]any{
		"chatId": created.ID, "workspaceId": chat.WorkspaceID, "mode": chat.Mode, "cwd": chat.CWD,
		"actorControllerReady": controllerReady, "sourceFile": filepath.Join(workspace, "shared.txt"),
	})
}
