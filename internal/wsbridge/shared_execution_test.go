package wsbridge

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc/omorpctest"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
	"github.com/lxzan/gws"
)

type sharedExecutionHarness struct {
	server      *httptest.Server
	bridge      *Handler
	manager     *session.Manager
	store       *cursorstore.Store
	shared      *session.SharedStore
	clients     map[string]*omorpc.Client
	daemons     map[string]*omorpctest.Daemon
	sessionDirs map[string]string
	rolesMu     *sync.RWMutex
	roles       map[string]identity.Role
	workspace   string
}

func newSharedExecutionHarness(t *testing.T) *sharedExecutionHarness {
	return newSharedExecutionHarnessWithEngine(t, "", "")
}

func newSharedExecutionHarnessWithEngine(t *testing.T, engineDir, providerURL string) *sharedExecutionHarness {
	t.Helper()
	root, err := os.MkdirTemp("", "shx-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(root) })
	workspace := filepath.Join(root, "workspace")
	if err := os.Mkdir(workspace, 0o700); err != nil {
		t.Fatal(err)
	}
	store, err := cursorstore.Open(filepath.Join(root, "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SaveWorkspace(cursorstore.Workspace{ID: "ws-shared", Name: "shared", Path: workspace}); err != nil {
		t.Fatal(err)
	}
	chat := cursorstore.Chat{ID: "shared-chat", WorkspaceID: "ws-shared", CreatedBy: "alice", Mode: cursorstore.ChatModeShared, CWD: workspace, Name: "shared", NameSource: cursorstore.NameSourceUser}
	if err := store.SaveChat(chat); err != nil {
		t.Fatal(err)
	}
	shared, err := session.OpenSharedStore(filepath.Join(root, "shared-execution-v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := shared.Admit("shared-chat", session.SharedActor{ID: "alice", Generation: "g1"}, true); err != nil {
		t.Fatal(err)
	}
	rolesMu := &sync.RWMutex{}
	roles := map[string]identity.Role{"alice": identity.RoleEditor, "bob": identity.RoleEditor}
	daemons := make(map[string]*omorpctest.Daemon, 2)
	clients := make(map[string]*omorpc.Client, 2)
	sessionDirs := make(map[string]string, 2)
	var runtimeContract *omorpc.RuntimeContract
	command := ""
	if engineDir != "" {
		command = filepath.Join(engineDir, "bin", "omo.js")
		runtimeContract, err = omorpc.LoadApprovedRuntime(command)
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, actor := range []string{"alice", "bob"} {
		daemonDir := filepath.Join(root, actor)
		if err := os.MkdirAll(daemonDir, 0o700); err != nil {
			t.Fatal(err)
		}
		sessionDirs[actor] = filepath.Join(daemonDir, "sessions", "webchat-private", actor, "shared-chat")
		if err := os.MkdirAll(sessionDirs[actor], 0o700); err != nil {
			t.Fatal(err)
		}
		chatRoot := filepath.Join(workspace, ".omo", "webchat-runtime", "v1", actor, "shared-chat")
		artifactRoot := filepath.Join(chatRoot, "generations", "g1")
		for _, path := range []string{
			artifactRoot, filepath.Join(chatRoot, "state"), filepath.Join(artifactRoot, "tmp"),
			filepath.Join(artifactRoot, "evidence"), filepath.Join(artifactRoot, "scripts"),
			filepath.Join(artifactRoot, "worktrees"),
		} {
			if err := os.MkdirAll(path, 0o700); err != nil {
				t.Fatal(err)
			}
		}
		if engineDir != "" {
			provider := map[string]any{
				"baseUrl": providerURL + "/v1",
				"api":     "openai-completions",
				"apiKey":  "webchat-shared-qa",
				"models": []any{map[string]any{
					"id": "fake", "name": "Deterministic shared QA", "reasoning": false,
					"input": []string{"text"}, "contextWindow": 128000, "maxTokens": 1024,
					"cost": map[string]int{"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0},
				}},
			}
			models, err := json.Marshal(map[string]any{"providers": map[string]any{"local": provider}})
			if err != nil {
				t.Fatal(err)
			}
			for path, content := range map[string][]byte{
				filepath.Join(daemonDir, "models.json"):   models,
				filepath.Join(daemonDir, "settings.json"): []byte(`{"defaultProvider":"local","defaultModel":"fake","compaction":{"keepRecentTokens":0}}`),
			} {
				if err := os.WriteFile(path, content, 0o600); err != nil {
					t.Fatal(err)
				}
			}
			homeDir := filepath.Join(daemonDir, "home")
			if err := os.MkdirAll(homeDir, 0o700); err != nil {
				t.Fatal(err)
			}
			memoryHome := filepath.Join(daemonDir, "memory")
			if err := os.MkdirAll(memoryHome, 0o700); err != nil {
				t.Fatal(err)
			}
			ensure, err := omorpc.EnsureDaemon(t.Context(), omorpc.EnsureConfig{
				RequireApprovedRuntime: true,
				RuntimeContract:        runtimeContract,
				AgentDir:               daemonDir,
				SocketPath:             filepath.Join(daemonDir, "rpc", "rpc.sock"),
				BinaryPath:             command,
				WorkingDir:             workspace,
				StateDir:               filepath.Join(daemonDir, "state"),
				Env: []string{
					"PATH=/usr/local/bin:/usr/bin:/bin", "HOME=" + homeDir,
					"OMO_CODING_AGENT_DIR=" + daemonDir, "SENPI_CODING_AGENT_DIR=" + daemonDir,
					"OMO_MEMORY_HOME=" + memoryHome,
					"OMO_RUNTIME=node", "SENPI_RUNTIME=node", "OMO_DISABLE_POSTHOG=1", "OMO_BIN=" + command,
				},
				ReadyTimeout: 60 * time.Second,
			})
			if err != nil {
				t.Fatalf("start sealed actor engine %s: %v", actor, err)
			}
			clients[actor] = ensure.Client
			t.Cleanup(func() {
				if err := ensure.StopBounded(15 * time.Second); err != nil {
					t.Errorf("stop sealed actor engine %s: %v", actor, err)
				}
			})
			continue
		}
		daemon := omorpctest.New(daemonDir)
		daemon.SetCapabilities([]string{"multi_session", "extension_events", "workspace_runtime_v1", "shared_checkpoint_v1"})
		if err := daemon.Start(); err != nil {
			t.Fatal(err)
		}
		client, err := omorpc.Dial(t.Context(), daemon.SocketPath())
		if err != nil {
			daemon.Stop()
			t.Fatal(err)
		}
		daemons[actor], clients[actor] = daemon, client
		t.Cleanup(func() {
			_ = client.Close()
			daemon.Stop()
		})
	}
	manager := session.NewManager(session.Config{
		Client: clients["alice"],
		Store:  session.NewSharedCursorStore((*CursorStore)(store), shared),
		RuntimeFor: func(ctx context.Context, chatID string) (*workspaceruntime.Profile, error) {
			actor, ok := session.SharedActorContextFrom(ctx)
			if !ok {
				return nil, fmt.Errorf("runtime profile is missing the shared actor context: %w", session.ErrSharedQuarantined)
			}
			return &workspaceruntime.Profile{
				Version: 1, WorkspaceID: "ws-shared", WorkspaceRoot: workspace, ChatID: chatID,
				Generation: "g1",
				ArtifactRoot: filepath.Join(workspace, ".omo", "webchat-runtime", "v1", actor.ID,
					chatID, "generations", "g1"),
				TaskStateRoot:     filepath.Join(workspace, ".omo", "webchat-runtime", "v1", actor.ID, chatID, "state"),
				DurableSessionDir: sessionDirs[actor.ID], Mode: "shared",
			}, nil
		},
		EngineFor: func(ctx context.Context, _ string) (session.Engine, error) {
			actor, ok := session.SharedActorContextFrom(ctx)
			if !ok {
				return session.Engine{}, fmt.Errorf("engine factory is missing the shared actor context: %w", session.ErrSharedQuarantined)
			}
			client := clients[actor.ID]
			if client == nil {
				return session.Engine{}, session.ErrSharedQuarantined
			}
			return session.Engine{Client: client}, nil
		},
	})
	bridge := New(Config{
		Manager: manager, Store: store, SharedExecution: shared, SharedCheckpointReady: true,
		Principal: func(r *http.Request) (auth.Principal, bool) {
			userID := r.Header.Get("X-Test-Actor")
			return auth.Principal{UserID: userID}, userID != ""
		},
		Authorize: func(userID, workspaceID string) identity.Role {
			rolesMu.RLock()
			defer rolesMu.RUnlock()
			if workspaceID == "ws-shared" {
				return roles[userID]
			}
			return identity.RoleNone
		},
		AuthorizeChat: func(userID, chatID string) identity.Role {
			rolesMu.RLock()
			defer rolesMu.RUnlock()
			if chatID == "shared-chat" {
				return roles[userID]
			}
			return identity.RoleNone
		},
		SharedActor: func(_ context.Context, userID string) (session.SharedActor, error) {
			if userID != "alice" && userID != "bob" {
				return session.SharedActor{}, session.ErrSharedQuarantined
			}
			return session.SharedActor{ID: userID, Generation: "g1"}, nil
		},
		AdmitChat: func(userID string, chatID string) error {
			actor := session.SharedActor{ID: userID, Generation: "g1"}
			if _, err := shared.Admit(chatID, actor, true); err != nil {
				return err
			}
			return nil
		},
	})
	server := httptest.NewServer(bridge)
	t.Cleanup(func() {
		server.Close()
		_ = manager.CloseAll(context.Background())
		bridge.CloseConnections()
	})
	return &sharedExecutionHarness{
		server: server, bridge: bridge, manager: manager, store: store, shared: shared,
		clients: clients, daemons: daemons, sessionDirs: sessionDirs, rolesMu: rolesMu, roles: roles, workspace: workspace,
	}
}

func (h *sharedExecutionHarness) connectActor(t *testing.T, actor string) (*gws.Conn, *collector) {
	t.Helper()
	frames := &collector{notify: make(chan struct{}, 32)}
	conn, _, err := gws.NewClient(frames, &gws.ClientOption{
		Addr:          "ws" + strings.TrimPrefix(h.server.URL, "http"),
		RequestHeader: http.Header{"X-Test-Actor": []string{actor}},
	})
	if err != nil {
		t.Fatal(err)
	}
	go conn.ReadLoop()
	frames.next(t, "hello")
	writeClient(t, conn, map[string]any{"type": "hello", "version": 2})
	t.Cleanup(func() { _ = conn.WriteClose(1000, nil) })
	return conn, frames
}

func (h *sharedExecutionHarness) seedActorSession(t *testing.T, actor string) string {
	t.Helper()
	path := filepath.Join(h.sessionDirs[actor], actor+"-native.jsonl")
	response, err := h.clients[actor].Call(t.Context(), omorpc.OpenSession{CWD: h.workspace, SessionPath: path})
	if err != nil {
		t.Fatal(err)
	}
	var opened omorpc.OpenSessionData
	if err := json.Unmarshal(response.Data, &opened); err != nil {
		t.Fatal(err)
	}
	if _, err := h.clients[actor].Call(t.Context(), omorpc.CloseSession{SessionID: opened.SessionID}); err != nil {
		t.Fatal(err)
	}
	if err := h.shared.BindNative("shared-chat", session.SharedActor{ID: actor, Generation: "g1"}, opened.State.SessionID, path); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestSharedQueuedActionHandoffRunsOnActorEngine(t *testing.T) {
	h := newSharedExecutionHarness(t)
	alicePath := h.seedActorSession(t, "alice")
	h.daemons["alice"].SetPromptScript(alicePath,
		map[string]any{"type": omorpctest.EventAgentStart},
		map[string]any{"type": "message_end", "message": map[string]any{
			"role": "assistant", "content": []any{map[string]any{
				"type": "toolCall", "name": "read", "arguments": map[string]any{"path": alicePath},
			}},
		}},
		map[string]any{"type": "message_end", "message": map[string]any{
			"role": "toolResult", "content": "read " + alicePath,
		}},
		map[string]any{"type": "message_end", "message": map[string]any{"role": "assistant", "content": "Alice's answer"}},
		map[string]any{"type": omorpctest.EventAgentSettled, "reason": "end_turn"},
	)
	releaseAliceRun := h.daemons["alice"].HoldPrompt(alicePath)
	defer releaseAliceRun()
	aliceConn, aliceFrames := h.connectActor(t, "alice")
	writeClient(t, aliceConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	aliceFrames.next(t, "ready")
	if opens := h.daemons["alice"].RequestCount(omorpc.CmdOpenSession); opens != 2 {
		t.Fatalf("controller native opens = %d, want seed plus route open", opens)
	}
	writeClient(t, aliceConn, map[string]any{
		"type": "chat.send", "sessionId": "shared-chat", "requestId": "alice-1",
		"run": map[string]any{"kind": "prompt", "message": "start a shared turn from " + alicePath, "images": []any{map[string]any{"data": "aW1hZ2U=", "mimeType": "image/png"}}},
	})
	aliceFrames.nextMatching(t, "ack", 5*time.Second, func(frame map[string]any) bool { return frame["requestId"] == "alice-1" })
	if !h.daemons["alice"].AwaitRequestCount(omorpc.CmdPrompt, 1, 5*time.Second) {
		t.Fatal("controller prompt did not reach Alice's actor-owned engine")
	}
	alicePrompt, ok := h.daemons["alice"].LastRequest(omorpc.CmdPrompt)["message"].(string)
	if !ok || strings.Contains(alicePrompt, alicePath) || !strings.Contains(alicePrompt, "[private path]") {
		t.Fatalf("Alice's private transcript path crossed the shared prompt boundary: %q", alicePrompt)
	}

	bobPath := h.seedActorSession(t, "bob")
	bobInitialOpens := h.daemons["bob"].RequestCount(omorpc.CmdOpenSession)

	bobConn, bobFrames := h.connectActor(t, "bob")
	writeClient(t, bobConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	ready := bobFrames.next(t, "ready")
	if ready["shared"] != true || ready["controller"] != false || ready["piSessionId"] != nil {
		t.Fatalf("foreign observer ready frame = %#v", ready)
	}
	if opens := h.daemons["bob"].RequestCount(omorpc.CmdOpenSession); opens != bobInitialOpens {
		t.Fatalf("foreign observer create opened a native route: opens=%d before=%d", opens, bobInitialOpens)
	}
	writeClient(t, bobConn, map[string]any{
		"type": "chat.send", "sessionId": "shared-chat", "requestId": "bob-steer",
		"run": map[string]any{"kind": "steer", "message": "steer Alice's turn"},
	})
	bobFrames.nextMatching(t, "error", 5*time.Second, func(frame map[string]any) bool {
		return frame["requestId"] == "bob-steer" && frame["code"] == "shared_controller_required"
	})
	writeClient(t, bobConn, map[string]any{
		"type": "approval.respond", "sessionId": "shared-chat", "id": "alice-approval",
		"requestId": "bob-approval", "confirmed": true,
	})
	bobFrames.nextMatching(t, "error", 5*time.Second, func(frame map[string]any) bool {
		return frame["requestId"] == "bob-approval" && frame["code"] == "shared_controller_required"
	})
	if h.daemons["alice"].RequestCount(omorpc.CmdSteer) != 0 || h.daemons["alice"].RequestCount(omorpc.CmdExtensionUIResponse) != 0 {
		t.Fatal("foreign steering or approval reached Alice's native route")
	}
	h.daemons["bob"].SetPromptScript(bobPath,
		map[string]any{"type": omorpctest.EventAgentStart},
		map[string]any{"type": "message_end", "message": map[string]any{"role": "assistant", "content": "Bob's answer"}},
		map[string]any{"type": omorpctest.EventAgentSettled, "reason": "end_turn"},
	)

	writeClient(t, bobConn, map[string]any{"type": "chat.send", "sessionId": "shared-chat", "requestId": "alice-1", "run": map[string]any{"kind": "prompt", "message": "run the shared tests from " + bobPath}})
	bobFrames.nextMatching(t, "ack", 5*time.Second, func(frame map[string]any) bool { return frame["requestId"] == "alice-1" })
	queueFrame := bobFrames.next(t, "shared.queue")
	queueActions, _ := queueFrame["actions"].([]any)
	foundQueuedAction := false
	for _, item := range queueActions {
		queueAction, _ := item.(map[string]any)
		if queueAction["requestId"] != "alice-1" {
			continue
		}
		foundQueuedAction = true
		if _, leaksPrompt := queueAction["prompt"]; leaksPrompt {
			t.Fatalf("shared queue exposed an undispatched prompt: %#v", queueAction)
		}
	}
	if !foundQueuedAction {
		t.Fatalf("Bob's action missing from shared queue projection: %#v", queueFrame)
	}
	if opens := h.daemons["bob"].RequestCount(omorpc.CmdOpenSession); opens != bobInitialOpens {
		t.Fatalf("queued foreign action opened Bob's route before Alice settled: opens=%d before=%d", opens, bobInitialOpens)
	}
	releaseAliceRun()
	if !h.daemons["bob"].AwaitRequestCount(omorpc.CmdOpenSession, bobInitialOpens+1, 5*time.Second) {
		t.Fatal("Bob's actor-owned route did not open after Alice's turn settled")
	}
	if !h.daemons["bob"].AwaitRequestCount(omorpc.CmdImportSharedCheckpoint, 1, 5*time.Second) {
		t.Fatal("Bob's actor-owned engine did not import the shared checkpoint")
	}
	if !h.daemons["bob"].AwaitRequestCount(omorpc.CmdPrompt, 1, 5*time.Second) {
		t.Fatal("Bob's queued prompt did not reach Bob's actor-owned engine")
	}
	bobPrompt, ok := h.daemons["bob"].LastRequest(omorpc.CmdPrompt)["message"].(string)
	if !ok || strings.Contains(bobPrompt, bobPath) || !strings.Contains(bobPrompt, "[private path]") {
		t.Fatalf("Bob's private transcript path crossed the shared prompt boundary: %q", bobPrompt)
	}
	requests := h.daemons["bob"].Requests()
	importIndex, openIndex, promptIndex := -1, -1, -1
	for i, request := range requests {
		switch request["type"] {
		case omorpc.CmdImportSharedCheckpoint:
			importIndex = i
		case omorpc.CmdOpenSession:
			if i > importIndex {
				openIndex = i
			}
		case omorpc.CmdPrompt:
			promptIndex = i
		}
	}
	if importIndex < 0 || openIndex <= importIndex || promptIndex <= openIndex {
		t.Fatalf("Bob requests were not import -> open -> prompt: import=%d open=%d prompt=%d", importIndex, openIndex, promptIndex)
	}
	importRequest := requests[importIndex]
	checkpoint, ok := importRequest["checkpoint"].(map[string]any)
	if !ok || checkpoint["chatId"] != "shared-chat" || checkpoint["revision"] != float64(1) {
		t.Fatalf("checkpoint import request = %#v", importRequest)
	}
	messages, ok := checkpoint["messages"].([]any)
	if !ok || len(messages) != 4 {
		t.Fatalf("shared checkpoint messages = %#v", checkpoint["messages"])
	}
	toolCallMessage, callOK := messages[1].(map[string]any)
	callText, callTextOK := toolCallMessage["text"].(string)
	if !callOK || !callTextOK || !strings.Contains(callText, "read") || strings.Contains(callText, alicePath) {
		t.Fatalf("shared tool call leaked arguments or was omitted: %#v", messages[1])
	}
	toolResultMessage, resultOK := messages[2].(map[string]any)
	resultText, resultTextOK := toolResultMessage["text"].(string)
	if !resultOK || !resultTextOK || toolResultMessage["role"] != "tool" ||
		!strings.Contains(resultText, "[private path]") || strings.Contains(resultText, alicePath) {
		t.Fatalf("shared tool result was omitted or leaked a private path: %#v", messages[2])
	}
	userMessage, ok := messages[0].(map[string]any)
	media, mediaOK := userMessage["media"].([]any)
	if !ok || !mediaOK || len(media) != 1 {
		t.Fatalf("shared image was absent from the imported checkpoint: %#v", messages[0])
	}
	userText, _ := userMessage["text"].(string)
	if strings.Contains(userText, alicePath) || !strings.Contains(userText, "[private path]") {
		t.Fatalf("published shared message retained Alice's private path: %q", userText)
	}
	if prompts := h.daemons["alice"].RequestCount(omorpc.CmdPrompt); prompts != 1 {
		t.Fatalf("Alice's engine received %d prompts, want only Alice's own", prompts)
	}
	bobFrames.nextMatching(t, "shared.projection", 5*time.Second, func(frame map[string]any) bool { return frame["revision"] == float64(2) })
	actions := h.shared.Actions("shared-chat")
	if len(actions) != 2 || actions[0].Actor.ID != "alice" || actions[0].State != session.SharedActionSettled ||
		actions[1].Actor.ID != "bob" || actions[1].State != session.SharedActionSettled ||
		actions[0].RequestID != actions[1].RequestID {
		t.Fatalf("queued shared actions = %+v", actions)
	}
}

func TestSharedHandoffUncertainPromptCannotMigrateAfterRestart(t *testing.T) {
	h := newSharedExecutionHarness(t)
	alicePath := h.seedActorSession(t, "alice")
	aliceActor := session.SharedActor{ID: "alice", Generation: "g1"}
	bobActor := session.SharedActor{ID: "bob", Generation: "g1"}
	aliceConn, aliceFrames := h.connectActor(t, "alice")
	writeClient(t, aliceConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	aliceFrames.next(t, "ready")
	if state := aliceFrames.next(t, "state"); state["sessionId"] != "shared-chat" {
		t.Fatalf("initial Alice state frame = %#v", state)
	}
	aliceBinding, err := h.shared.BindingFor("shared-chat", aliceActor)
	if err != nil || aliceBinding.SessionFile == "" {
		t.Fatalf("Alice native binding = %+v, %v", aliceBinding, err)
	}
	header, err := json.Marshal(map[string]any{
		"type": "session", "version": 3, "id": aliceBinding.SessionID,
		"timestamp": time.Now().UTC().Format(time.RFC3339Nano), "cwd": filepath.Dir(aliceBinding.SessionFile),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(aliceBinding.SessionFile, append(header, '\n'), 0o600); err != nil {
		t.Fatal(err)
	}
	h.daemons["alice"].SetPromptScript(alicePath,
		map[string]any{"type": omorpctest.EventAgentStart},
		map[string]any{"type": "message_end", "message": map[string]any{"role": "assistant", "content": "possibly delivered"}},
		map[string]any{"type": omorpctest.EventAgentSettled, "reason": "end_turn"},
	)
	releasePrompt := h.daemons["alice"].BlockHandler(omorpc.CmdPrompt)
	defer releasePrompt()

	bobInitialOpens := h.daemons["bob"].RequestCount(omorpc.CmdOpenSession)
	bobConn, bobFrames := h.connectActor(t, "bob")
	writeClient(t, bobConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	if ready := bobFrames.next(t, "ready"); ready["piSessionId"] != nil {
		t.Fatalf("foreign observer opened a native route: %#v", ready)
	}
	writeClient(t, aliceConn, map[string]any{
		"type": "chat.send", "sessionId": "shared-chat", "requestId": "alice-uncertain",
		"run": map[string]any{"kind": "prompt", "message": "this prompt may have reached the engine"},
	})
	aliceFrames.nextMatching(t, "ack", 5*time.Second, func(frame map[string]any) bool {
		return frame["requestId"] == "alice-uncertain"
	})
	if !h.daemons["alice"].AwaitRequestCount(omorpc.CmdPrompt, 1, 5*time.Second) {
		t.Fatal("uncertain prompt was not written to Alice's engine")
	}
	h.daemons["alice"].DropConnections()
	aliceFrames.nextMatching(t, "shared.queue", 5*time.Second, func(frame map[string]any) bool {
		actions, _ := frame["actions"].([]any)
		for _, item := range actions {
			action, _ := item.(map[string]any)
			if action["actor"] == "alice" && action["requestId"] == "alice-uncertain" &&
				action["state"] == string(session.SharedActionUncertain) {
				return true
			}
		}
		return false
	})
	recoveredState := aliceFrames.nextWithin(t, "state", 5*time.Second)
	if recoveredState["sessionId"] != "shared-chat" {
		t.Fatalf("recovered Alice state frame = %#v", recoveredState)
	}
	recoveredBinding, err := h.shared.BindingFor("shared-chat", aliceActor)
	if err != nil || recoveredBinding.SessionID != aliceBinding.SessionID || recoveredBinding.SessionFile != aliceBinding.SessionFile {
		t.Fatalf("uncertain recovery changed Alice's native identity: before=%+v after=%+v err=%v", aliceBinding, recoveredBinding, err)
	}
	actions := h.shared.Actions("shared-chat")
	if len(actions) != 1 || actions[0].State != session.SharedActionUncertain {
		t.Fatalf("lost prompt outcome was not retained as uncertain: %+v", actions)
	}

	restarted, err := session.OpenSharedStore(filepath.Join(filepath.Dir(h.workspace), "shared-execution-v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := restarted.Transfer("shared-chat", bobActor, func() error { return nil }); !errors.Is(err, session.ErrSharedNotQuiescent) ||
		!errors.Is(err, session.ErrSharedActionUncertain) {
		t.Fatalf("uncertain action allowed controller transfer after store restart: %v", err)
	}
	replay, created, err := restarted.BeginAction("shared-chat", aliceActor, "alice-uncertain", "prompt", "this prompt may have reached the engine")
	if err != nil || created || replay.State != session.SharedActionUncertain {
		t.Fatalf("uncertain prompt replay = %+v, created=%v, err=%v", replay, created, err)
	}
	if binding, err := restarted.BindingFor("shared-chat", bobActor); err != nil || binding.SessionFile != "" || binding.SessionID != "" {
		t.Fatalf("uncertain delivery created Bob's native binding: %+v, %v", binding, err)
	}
	if opens := h.daemons["bob"].RequestCount(omorpc.CmdOpenSession); opens != bobInitialOpens {
		t.Fatalf("uncertain delivery opened Bob's native route: opens=%d before=%d", opens, bobInitialOpens)
	}
	if entries, err := os.ReadDir(h.sessionDirs["bob"]); err != nil || len(entries) != 0 {
		t.Fatalf("uncertain delivery created Bob's native history: %v %v", entries, err)
	}
}

func TestSharedRevocation(t *testing.T) {
	h := newSharedExecutionHarness(t)
	alicePath := h.seedActorSession(t, "alice")
	h.daemons["alice"].SetPromptScript(alicePath,
		map[string]any{"type": omorpctest.EventAgentStart},
		map[string]any{"type": "message_end", "message": map[string]any{"role": "assistant", "content": "Alice completed"}},
		map[string]any{"type": omorpctest.EventAgentSettled, "reason": "end_turn"},
	)
	releaseRun := h.daemons["alice"].HoldPrompt(alicePath)
	defer releaseRun()

	aliceConn, aliceFrames := h.connectActor(t, "alice")
	writeClient(t, aliceConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	aliceFrames.next(t, "ready")
	writeClient(t, aliceConn, map[string]any{
		"type": "chat.send", "sessionId": "shared-chat", "requestId": "alice-active",
		"run": map[string]any{"kind": "prompt", "message": "finish the active turn"},
	})
	aliceFrames.nextMatching(t, "ack", 5*time.Second, func(frame map[string]any) bool { return frame["requestId"] == "alice-active" })
	if !h.daemons["alice"].AwaitRequestCount(omorpc.CmdPrompt, 1, 5*time.Second) {
		t.Fatal("Alice's turn did not enter the engine")
	}

	bobConn, bobFrames := h.connectActor(t, "bob")
	writeClient(t, bobConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	bobFrames.next(t, "ready")
	writeClient(t, bobConn, map[string]any{
		"type": "chat.send", "sessionId": "shared-chat", "requestId": "bob-revoked",
		"run": map[string]any{"kind": "prompt", "message": "run after Alice"},
	})
	bobFrames.nextMatching(t, "ack", 5*time.Second, func(frame map[string]any) bool { return frame["requestId"] == "bob-revoked" })

	h.rolesMu.Lock()
	h.roles["bob"] = identity.RoleNone
	h.rolesMu.Unlock()
	releaseRun()

	aliceFrames.nextMatching(t, "shared.queue", 5*time.Second, func(frame map[string]any) bool {
		actions, _ := frame["actions"].([]any)
		for _, item := range actions {
			action, _ := item.(map[string]any)
			if action["requestId"] == "bob-revoked" && action["state"] == string(session.SharedActionCancelled) {
				return true
			}
		}
		return false
	})
	if opens := h.daemons["bob"].RequestCount(omorpc.CmdOpenSession); opens != 0 {
		t.Fatalf("revoked actor opened a native route: %d", opens)
	}
	if prompts := h.daemons["bob"].RequestCount(omorpc.CmdPrompt); prompts != 0 {
		t.Fatalf("revoked actor executed %d prompts", prompts)
	}

	h.rolesMu.Lock()
	h.roles["bob"] = identity.RoleEditor
	h.rolesMu.Unlock()
	reconnected, reconnectedFrames := h.connectActor(t, "bob")
	writeClient(t, reconnected, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	reconnectedFrames.next(t, "ready")
	writeClient(t, reconnected, map[string]any{
		"type": "chat.send", "sessionId": "shared-chat", "requestId": "bob-revoked",
		"run": map[string]any{"kind": "prompt", "message": "run after Alice"},
	})
	reconnectedFrames.nextMatching(t, "error", 5*time.Second, func(frame map[string]any) bool {
		return frame["requestId"] == "bob-revoked" && frame["code"] == "shared_action_revoked"
	})
	if prompts := h.daemons["bob"].RequestCount(omorpc.CmdPrompt); prompts != 0 {
		t.Fatalf("revoked request replay executed %d prompts", prompts)
	}
}

func TestSharedPublication(t *testing.T) {
	h := newSharedExecutionHarness(t)
	alicePath := h.seedActorSession(t, "alice")
	bobPath := h.seedActorSession(t, "bob")
	h.daemons["alice"].SetPromptScript(alicePath,
		map[string]any{"type": omorpctest.EventAgentStart},
		map[string]any{"type": "message_end", "message": map[string]any{"role": "assistant", "content": "Alice's private completion"}},
		map[string]any{"type": omorpctest.EventAgentSettled, "reason": "end_turn"},
	)
	h.daemons["bob"].SetPromptScript(bobPath,
		map[string]any{"type": omorpctest.EventAgentStart},
		map[string]any{"type": "message_end", "message": map[string]any{"role": "assistant", "content": "Bob's answer"}},
		map[string]any{"type": omorpctest.EventAgentSettled, "reason": "end_turn"},
	)
	releaseRun := h.daemons["alice"].HoldPrompt(alicePath)
	defer releaseRun()

	aliceConn, aliceFrames := h.connectActor(t, "alice")
	writeClient(t, aliceConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	aliceFrames.next(t, "ready")
	writeClient(t, aliceConn, map[string]any{
		"type": "chat.send", "sessionId": "shared-chat", "requestId": "alice-private",
		"run": map[string]any{"kind": "prompt", "message": "private until authorized"},
	})
	aliceFrames.nextMatching(t, "ack", 5*time.Second, func(frame map[string]any) bool { return frame["requestId"] == "alice-private" })

	bobConn, bobFrames := h.connectActor(t, "bob")
	writeClient(t, bobConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	bobFrames.next(t, "ready")
	writeClient(t, bobConn, map[string]any{
		"type": "chat.send", "sessionId": "shared-chat", "requestId": "bob-after-revocation",
		"run": map[string]any{"kind": "prompt", "message": "continue the shared work"},
	})
	bobFrames.nextMatching(t, "ack", 5*time.Second, func(frame map[string]any) bool { return frame["requestId"] == "bob-after-revocation" })

	h.rolesMu.Lock()
	h.roles["alice"] = identity.RoleNone
	h.rolesMu.Unlock()
	releaseRun()
	bobFrames.nextMatching(t, "shared.projection", 5*time.Second, func(frame map[string]any) bool { return frame["revision"] == float64(1) })

	controller, ok := h.shared.Controller("shared-chat")
	if !ok || controller.Actor.ID != "bob" {
		t.Fatalf("controller after revoked publication = %+v (ok=%v), want Bob", controller, ok)
	}
	_, _, revisions, ok := h.shared.Projection("shared-chat")
	if !ok || len(revisions) != 1 || revisions[0].Actor != "bob" {
		t.Fatalf("shared revisions contain revoked output: %+v (ok=%v)", revisions, ok)
	}
	for _, message := range revisions[0].Messages {
		if strings.Contains(message.Text, "Alice's private completion") || strings.Contains(message.Text, alicePath) {
			t.Fatalf("revoked controller output was published: %+v", message)
		}
	}
	if prompts := h.daemons["bob"].RequestCount(omorpc.CmdPrompt); prompts != 1 {
		t.Fatalf("Bob's queued action executed %d times", prompts)
	}
	if prompts := h.daemons["alice"].RequestCount(omorpc.CmdPrompt); prompts != 1 {
		t.Fatalf("Alice's own action executed %d times", prompts)
	}
	if opens := h.daemons["bob"].RequestCount(omorpc.CmdOpenSession); opens != 2 {
		t.Fatalf("Bob's session opens = %d (seed plus shared route)", opens)
	}
	if h.daemons["bob"].LastRequest(omorpc.CmdOpenSession)["sessionPath"] != bobPath {
		t.Fatal("shared action did not reopen Bob's own durable session path")
	}
}
