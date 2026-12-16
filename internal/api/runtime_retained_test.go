package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc/omorpctest"
	"github.com/DevNewbie1826/omo-webchat/internal/sendqueue"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

func TestRuntimeCleanup_retained_inventory_is_owner_scoped(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	chat, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = "isolated"
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	service := workspaceruntime.New(filepath.Join(t.TempDir(), "registry"), workspaceruntime.LocalBackend{})
	f.server.runtimes = service
	root := filepath.Dir(service.RegistryDir())
	record, err := service.Ensure(t.Context(), workspaceruntime.Request{
		WorkspaceID: "ws-matrix", WorkspaceRoot: root, ChatID: "chat-owned",
		Owner: "owner", OwnerKey: "owner", AgentDir: filepath.Join(root, "owner-home"), Mode: "isolated",
	})
	if err != nil {
		t.Fatal(err)
	}

	owner := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodGet, "/api/runtime/retained", nil))
	if owner.Code != http.StatusOK || !strings.Contains(owner.Body.String(), record.Profile.ChatID) {
		t.Fatalf("owner inventory status=%d body=%s", owner.Code, owner.Body.String())
	}
	editor := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(http.MethodGet, "/api/runtime/retained", nil))
	if editor.Code != http.StatusOK || strings.Contains(editor.Body.String(), record.Profile.ChatID) {
		t.Fatalf("foreign inventory status=%d body=%s", editor.Code, editor.Body.String())
	}
}

func TestRuntimeCleanup_removes_owned_clean_generation(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.manager = session.NewManager(session.Config{})
	t.Cleanup(func() { _ = f.server.manager.CloseAll(context.Background()) })
	f.server.cfg.OIDCIssuer = "https://issuer.example"
	queue, err := sendqueue.Load(filepath.Join(t.TempDir(), "queue-v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	f.server.queue = queue
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	workspace.Path = t.TempDir()
	if err := f.cursors.SaveWorkspace(workspace); err != nil {
		t.Fatal(err)
	}
	chat, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = "isolated"
	chat.CreatedBy = "owner"
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	service := workspaceruntime.New(filepath.Join(t.TempDir(), "registry"), workspaceruntime.LocalBackend{})
	f.server.runtimes = service
	record, err := service.Ensure(t.Context(), workspaceruntime.Request{
		WorkspaceID: workspace.ID, WorkspaceRoot: workspace.Path, ChatID: chat.ID,
		Owner: "owner", OwnerKey: "local", AgentDir: filepath.Join(t.TempDir(), "agent"), Mode: "isolated",
	})
	if err != nil {
		t.Fatal(err)
	}
	listed := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodGet, "/api/runtime/retained", nil))
	if listed.Code != http.StatusOK {
		t.Fatalf("inventory status=%d body=%s", listed.Code, listed.Body.String())
	}
	var inventory struct {
		Items []struct {
			workspaceruntime.RetainedWork
			LivenessKnown *bool `json:"livenessKnown"`
		} `json:"items"`
	}
	if err := json.Unmarshal(listed.Body.Bytes(), &inventory); err != nil || len(inventory.Items) != 1 || !inventory.Items[0].Eligible {
		t.Fatalf("preview = %+v, %v; body=%s", inventory.Items, err, listed.Body.String())
	}
	if inventory.Items[0].LivenessKnown == nil || !*inventory.Items[0].LivenessKnown {
		t.Fatalf("clean generation liveness certainty = %+v, want known", inventory.Items[0].LivenessKnown)
	}
	foreign := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(http.MethodPost,
		"/api/runtime/retained/chat-owned/cleanup", strings.NewReader(`{"revision":"`+inventory.Items[0].Revision+`"}`)))
	if foreign.Code != http.StatusNotFound {
		t.Fatalf("foreign cleanup status=%d body=%s", foreign.Code, foreign.Body.String())
	}
	if _, err := os.Stat(record.Profile.ArtifactRoot); err != nil {
		t.Fatalf("foreign cleanup removed work: %v", err)
	}
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodPost, "/api/runtime/retained/chat-owned/cleanup", strings.NewReader(`{"revision":"`+inventory.Items[0].Revision+`"}`)))
	if response.Code != http.StatusNoContent {
		t.Fatalf("cleanup status=%d body=%s", response.Code, response.Body.String())
	}
	if _, err := os.Lstat(record.Profile.ArtifactRoot); !os.IsNotExist(err) {
		t.Fatalf("generation remains: %v", err)
	}
}

func TestRuntimeCleanup_preservesBrowserQueuedMessagesEvenWithDiscard(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.manager = session.NewManager(session.Config{})
	t.Cleanup(func() { _ = f.server.manager.CloseAll(context.Background()) })
	f.server.cfg.OIDCIssuer = "https://issuer.example"
	queue, err := sendqueue.Load(filepath.Join(t.TempDir(), "queue-v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	f.server.queue = queue
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	workspace.Path = t.TempDir()
	if err := f.cursors.SaveWorkspace(workspace); err != nil {
		t.Fatal(err)
	}
	chat, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode, chat.CreatedBy = "isolated", "owner"
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	service := workspaceruntime.New(filepath.Join(t.TempDir(), "registry"), workspaceruntime.LocalBackend{})
	f.server.runtimes = service
	record, err := service.Ensure(t.Context(), workspaceruntime.Request{
		WorkspaceID: workspace.ID, WorkspaceRoot: workspace.Path, ChatID: chat.ID,
		Owner: "owner", OwnerKey: "local", AgentDir: filepath.Join(t.TempDir(), "agent"), Mode: "isolated",
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := queue.Append(chat.ID, sendqueue.Item{Text: "keep this queued"}); err != nil {
		t.Fatal(err)
	}
	listed := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodGet, "/api/runtime/retained", nil))
	if listed.Code != http.StatusOK {
		t.Fatalf("inventory status=%d body=%s", listed.Code, listed.Body.String())
	}
	var inventory struct {
		Items []workspaceruntime.RetainedWork `json:"items"`
	}
	if err := json.Unmarshal(listed.Body.Bytes(), &inventory); err != nil || len(inventory.Items) != 1 || !inventory.Items[0].Active {
		t.Fatalf("preview = %+v, %v; body=%s", inventory.Items, err, listed.Body.String())
	}
	request := strings.NewReader(`{"revision":"` + inventory.Items[0].Revision + `","discard":true}`)
	response := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodPost,
		"/api/runtime/retained/chat-owned/cleanup", request))
	if response.Code != http.StatusConflict {
		t.Fatalf("cleanup status=%d body=%s", response.Code, response.Body.String())
	}
	if snapshot := queue.Snapshot(chat.ID); len(snapshot.Items) != 1 || snapshot.Items[0].Text != "keep this queued" {
		t.Fatalf("queued message was lost: %+v", snapshot)
	}
	if _, err := os.Stat(record.Profile.ArtifactRoot); err != nil {
		t.Fatalf("queued message cleanup removed runtime: %v", err)
	}
}

func TestRuntimeCleanup_inventoryRequiresCurrentProjectAccess(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	chat, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = "isolated"
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	service := workspaceruntime.New(filepath.Join(t.TempDir(), "registry"), workspaceruntime.LocalBackend{})
	f.server.runtimes = service
	if _, err := service.Ensure(t.Context(), workspaceruntime.Request{
		WorkspaceID: workspace.ID, WorkspaceRoot: workspace.Path, ChatID: chat.ID,
		Owner: "owner", OwnerKey: "owner", AgentDir: filepath.Join(t.TempDir(), "agent"), Mode: "isolated",
	}); err != nil {
		t.Fatal(err)
	}
	if err := f.identities.DeleteGrant(workspace.ID, "user:owner"); err != nil {
		t.Fatal(err)
	}
	listed := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodGet, "/api/runtime/retained", nil))
	if listed.Code != http.StatusOK || strings.Contains(listed.Body.String(), chat.ID) {
		t.Fatalf("revoked owner inventory status=%d body=%s", listed.Code, listed.Body.String())
	}
	cleaned := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(http.MethodPost,
		"/api/runtime/retained/"+chat.ID+"/cleanup", strings.NewReader(`{"revision":"anything"}`)))
	if cleaned.Code != http.StatusNotFound {
		t.Fatalf("revoked owner cleanup status=%d body=%s", cleaned.Code, cleaned.Body.String())
	}
}

func TestRuntimeCleanup_completion_reclaims_only_clean_generation(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.manager = session.NewManager(session.Config{})
	t.Cleanup(func() { _ = f.server.manager.CloseAll(context.Background()) })
	f.server.cfg.OIDCIssuer = "https://issuer.example"
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	workspace.Path = t.TempDir()
	if err := f.cursors.SaveWorkspace(workspace); err != nil {
		t.Fatal(err)
	}
	chat, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode, chat.CreatedBy = "isolated", "owner"
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	service := workspaceruntime.New(filepath.Join(t.TempDir(), "registry"), workspaceruntime.LocalBackend{})
	f.server.runtimes = service
	record, err := service.Ensure(t.Context(), workspaceruntime.Request{
		WorkspaceID: workspace.ID, WorkspaceRoot: workspace.Path, ChatID: chat.ID,
		Owner: "owner", OwnerKey: "local", AgentDir: filepath.Join(t.TempDir(), "agent"), Mode: "isolated",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.server.reclaimCleanRuntime(t.Context(), "owner", record); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(record.Profile.ArtifactRoot); !os.IsNotExist(err) {
		t.Fatalf("clean terminal generation remains: %v", err)
	}

	dirtyChat := chat
	dirtyChat.ID = "chat-dirty"
	if err := f.cursors.SaveChat(dirtyChat); err != nil {
		t.Fatal(err)
	}
	dirty, err := service.Ensure(t.Context(), workspaceruntime.Request{
		WorkspaceID: workspace.ID, WorkspaceRoot: workspace.Path, ChatID: dirtyChat.ID,
		Owner: "owner", OwnerKey: "local", AgentDir: filepath.Join(t.TempDir(), "agent"), Mode: "isolated",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dirty.CWD(), "unfinished.txt"), []byte("retain"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := f.server.reclaimCleanRuntime(t.Context(), "owner", dirty); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(filepath.Join(dirty.CWD(), "unfinished.txt")); err != nil || string(data) != "retain" {
		t.Fatalf("dirty terminal work was lost: %q %v", data, err)
	}
}

func TestRuntimeCompletionLifecycleEventAutomaticallyRemovesCleanRuntime(t *testing.T) {
	f := newAuthzFixture(t)
	if err := f.identities.PutUser(identity.User{ID: "local", Admin: true}); err != nil {
		t.Fatal(err)
	}
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	workspace.Path = t.TempDir()
	if err := os.MkdirAll(workspace.Path, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveWorkspace(workspace); err != nil {
		t.Fatal(err)
	}
	chat, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode, chat.CreatedBy, chat.CWD = cursorstore.ChatModeIsolated, "local", workspace.Path
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	agentDir := filepath.Join(t.TempDir(), "agent")
	t.Setenv("OMO_CODING_AGENT_DIR", agentDir)
	runtimes := workspaceruntime.New(filepath.Join(f.cursors.StateDir(), "workspace-runtimes"), workspaceruntime.LocalBackend{})
	f.server.runtimes = runtimes

	daemonDir, err := os.MkdirTemp("/projects/omo-webchat/.omo/t", "r")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(daemonDir) })
	daemon := omorpctest.New(daemonDir)
	daemon.SetCapabilities([]string{"multi_session", "extension_events", "workspace_runtime_v1"})
	daemon.SetDefaultPromptScript(
		map[string]any{"type": omorpctest.EventAgentStart},
		map[string]any{"type": omorpctest.EventAgentEnd, "willRetry": false},
		map[string]any{"type": omorpctest.EventAgentSettled, "reason": "end_turn"},
		map[string]any{"type": "session_lifecycle", "lifecycle": map[string]any{
			"state": "done", "seq": 1, "epoch": 1, "role": "root", "selfSettleEligible": true, "persisted": true,
			"epochSealed": true, "runActive": false, "interrupted": false, "completionId": "native-session:1",
			"waitingOn": map[string]any{"children": 0, "background": []any{}, "human": []any{}}, "holds": []any{},
		}},
	)
	if err := daemon.Start(); err != nil {
		t.Fatal(err)
	}
	client, err := omorpc.Dial(t.Context(), daemon.SocketPath())
	if err != nil {
		daemon.Stop()
		t.Fatal(err)
	}
	finished := make(chan struct{}, 1)
	queue, err := sendqueue.Load(filepath.Join(t.TempDir(), "queue-v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	f.server.queue = queue
	manager := session.NewManager(session.Config{
		Client: client, Store: (*wsbridge.CursorStore)(f.cursors),
		RuntimeFor: func(ctx context.Context, chatID string) (*workspaceruntime.Profile, error) {
			return f.server.runtimeForOpen(ctx, chatID)
		},
		OnRuntimeTerminal: func(completion session.RuntimeCompletion) {
			version := f.server.chatLifecycleVersion(completion.ChatID)
			go func() {
				f.server.reclaimRuntimeOnTerminal(completion, version)
				finished <- struct{}{}
			}()
		},
	})
	f.server.manager = manager
	t.Cleanup(func() {
		_ = manager.CloseAll(context.Background())
		_ = client.Close()
		daemon.Stop()
	})

	_, _, detach, err := manager.Acquire(t.Context(), adoptionChatRef{chat: chat}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if detach != nil {
		defer detach()
	}
	record, err := runtimes.Lookup(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	live, ok := manager.Get(chat.ID)
	if !ok {
		t.Fatal("runtime-backed session was not published")
	}
	if err := live.SendPrompt(t.Context(), "finish clean turn", nil); err != nil {
		t.Fatal(err)
	}
	select {
	case <-finished:
	case <-time.After(10 * time.Second):
		t.Fatal("authoritative session_lifecycle completion did not settle cleanup")
	}
	updated, err := f.cursors.GetChat(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	cleanupState := manager.ChatCleanupState(chat.ID, updated.DurableSessionID, updated.SessionFile)
	if !cleanupState.Known || !cleanupState.Quiescent || !cleanupState.Discardable {
		t.Fatalf("guarded stop did not retain exact quiescence evidence: %+v", cleanupState)
	}
	if _, err := runtimes.Lookup(chat.ID); !os.IsNotExist(err) {
		t.Fatalf("terminal lifecycle retained clean runtime: %v", err)
	}
	if _, err := os.Lstat(record.Profile.ArtifactRoot); !os.IsNotExist(err) {
		t.Fatalf("terminal lifecycle left its generation on disk: %v", err)
	}
}

func TestRuntimeCleanup_previewInvalidatedBySessionLifecycleSequence(t *testing.T) {
	f := newAuthzFixture(t)
	if err := f.identities.PutUser(identity.User{ID: "local", Admin: true}); err != nil {
		t.Fatal(err)
	}
	localToken, err := f.server.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	workspace.Path = t.TempDir()
	if err := os.MkdirAll(workspace.Path, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveWorkspace(workspace); err != nil {
		t.Fatal(err)
	}
	chat, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode, chat.CreatedBy, chat.CWD = cursorstore.ChatModeIsolated, "local", workspace.Path
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	agentDir := t.TempDir()
	t.Setenv("OMO_CODING_AGENT_DIR", agentDir)
	runtimes := workspaceruntime.New(filepath.Join(t.TempDir(), "registry"), workspaceruntime.LocalBackend{})
	f.server.runtimes = runtimes
	queue, err := sendqueue.Load(filepath.Join(t.TempDir(), "queue-v1.json"))
	if err != nil {
		t.Fatal(err)
	}
	f.server.queue = queue

	daemonDir, err := os.MkdirTemp("/projects/omo-webchat/.omo/t", "r")
	if err != nil {
		t.Fatal(err)
	}
	daemon := omorpctest.New(daemonDir)
	daemon.SetCapabilities([]string{"multi_session", "extension_events", "workspace_runtime_v1"})
	if err := daemon.Start(); err != nil {
		t.Fatal(err)
	}
	client, err := omorpc.Dial(t.Context(), daemon.SocketPath())
	if err != nil {
		daemon.Stop()
		t.Fatal(err)
	}
	lifecycleObserved := make(chan session.RuntimeCompletion, 1)
	manager := session.NewManager(session.Config{
		Client: client, Store: (*wsbridge.CursorStore)(f.cursors),
		RuntimeFor: func(ctx context.Context, chatID string) (*workspaceruntime.Profile, error) {
			return f.server.runtimeForOpen(ctx, chatID)
		},
		OnRuntimeTerminal: func(completion session.RuntimeCompletion) {
			lifecycleObserved <- completion
		},
	})
	f.server.manager = manager
	t.Cleanup(func() {
		_ = manager.CloseAll(context.Background())
		_ = client.Close()
		daemon.Stop()
		_ = os.RemoveAll(daemonDir)
	})

	_, _, detach, err := manager.Acquire(t.Context(), adoptionChatRef{chat: chat}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if detach != nil {
		defer detach()
	}
	updatedChat, err := f.cursors.GetChat(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	record, err := runtimes.Lookup(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	listed := serveAs(f.server.Handler(), localToken, httptest.NewRequest(http.MethodGet, "/api/runtime/retained", nil))
	if listed.Code != http.StatusOK {
		t.Fatalf("inventory status=%d body=%s", listed.Code, listed.Body.String())
	}
	var inventory struct {
		Items []workspaceruntime.RetainedWork `json:"items"`
	}
	if err := json.Unmarshal(listed.Body.Bytes(), &inventory); err != nil || len(inventory.Items) != 1 || !inventory.Items[0].Eligible {
		t.Fatalf("preview = %+v, %v; body=%s", inventory.Items, err, listed.Body.String())
	}

	daemon.EmitSession(updatedChat.SessionFile, map[string]any{"type": "session_lifecycle", "lifecycle": map[string]any{
		"state": "done", "seq": 1, "epoch": 2, "role": "root", "selfSettleEligible": true, "persisted": true,
		"epochSealed": true, "runActive": false, "interrupted": false, "completionId": "native-session:1",
		"waitingOn": map[string]any{"children": 0, "background": []any{}, "human": []any{}}, "holds": []any{},
	}})
	select {
	case <-lifecycleObserved:
	case <-time.After(3 * time.Second):
		t.Fatal("authoritative lifecycle event was not dispatched")
	}
	response := serveAs(f.server.Handler(), localToken, httptest.NewRequest(http.MethodPost,
		"/api/runtime/retained/"+chat.ID+"/cleanup",
		strings.NewReader(`{"revision":"`+inventory.Items[0].Revision+`"}`)))
	if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "preview is stale") {
		t.Fatalf("stale lifecycle cleanup status=%d body=%s", response.Code, response.Body.String())
	}
	if _, err := os.Stat(record.Profile.ArtifactRoot); err != nil {
		t.Fatalf("stale lifecycle preview removed runtime: %v", err)
	}
}

func TestRuntimeCompletionMatchesExactSessionAndGeneration(t *testing.T) {
	profile := workspaceruntime.Profile{
		Version: 1, WorkspaceID: "workspace", WorkspaceRoot: "/workspace", ChatID: "chat",
		Generation: "generation-one", ArtifactRoot: "/workspace/.omo/generations/generation-one",
		TaskStateRoot: "/workspace/.omo/state", DurableSessionDir: "/agent/sessions/chat", Mode: "isolated",
	}
	chat := cursorstore.Chat{
		ID: "chat", WorkspaceID: "workspace", CreatedBy: "owner", Mode: cursorstore.ChatModeIsolated,
		CWD: profile.CWD(), SessionFile: filepath.Join(profile.DurableSessionDir, "native.jsonl"),
		DurableSessionID: "native-session",
	}
	record := workspaceruntime.Record{Owner: "owner", Profile: profile}
	completion := session.RuntimeCompletion{
		ChatID: chat.ID, SessionID: chat.DurableSessionID, SessionFile: chat.SessionFile,
		CompletionID: "native-session:1", WorkspaceRuntime: profile,
	}
	if !runtimeCompletionMatches(chat, record, completion, "owner") {
		t.Fatal("matching completion identity was rejected")
	}
	if runtimeCompletionMatches(chat, record, completion, "other") {
		t.Fatal("completion owner mismatch was accepted")
	}
	replaced := record
	replaced.Profile.Generation = "generation-two"
	if runtimeCompletionMatches(chat, replaced, completion, "owner") {
		t.Fatal("replacement runtime generation was accepted")
	}
	rebound := chat
	rebound.DurableSessionID = "new-session"
	if runtimeCompletionMatches(rebound, record, completion, "owner") {
		t.Fatal("replacement native session identity was accepted")
	}
}

func TestRuntimePreviewRevisionBindsActivityAndLifecycleIdentity(t *testing.T) {
	chat := cursorstore.Chat{
		ID: "chat", WorkspaceID: "workspace", CWD: "/workspace/private",
		SessionFile: "/agent/sessions/chat/native.jsonl", DurableSessionID: "native",
		LastUsedAt: 42,
	}
	base := "worktree-preview"
	quiescent := runtimePreviewRevision(base, false, 7, 0, 0, chat)
	if runtimePreviewRevision(base, true, 7, 0, 0, chat) == quiescent {
		t.Fatal("active state did not invalidate the preview")
	}
	if runtimePreviewRevision(base, false, 8, 0, 0, chat) == quiescent {
		t.Fatal("chat lifecycle change did not invalidate the preview")
	}
	if runtimePreviewRevision(base, false, 7, 2, 9, chat) == quiescent {
		t.Fatal("session lifecycle change did not invalidate the preview")
	}
	chat.DurableSessionID = "replacement"
	if runtimePreviewRevision(base, false, 7, 0, 0, chat) == quiescent {
		t.Fatal("native session replacement did not invalidate the preview")
	}
}
