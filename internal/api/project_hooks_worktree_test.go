package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

func TestCreateChat_UsesDedicatedWorktreeWhenWorktreeInitIsEnabled(t *testing.T) {
	f := newAuthzFixture(t)
	root := f.server.cfg.Root
	initProjectWorktreeTestRepo(t, root)
	if err := os.WriteFile(filepath.Join(root, "root-only.txt"), []byte("untracked"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "worktree-init", true); err != nil {
		t.Fatal(err)
	}

	response := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(
		http.MethodPost,
		"/api/workspaces/ws-matrix/chats",
		strings.NewReader(`{}`),
	))
	if response.Code != http.StatusCreated {
		t.Fatalf("create chat: status %d, body %s", response.Code, response.Body)
	}
	var chat chatResponse
	if err := json.Unmarshal(response.Body.Bytes(), &chat); err != nil {
		t.Fatalf("decode chat response: %v", err)
	}
	wantCWD := filepath.Join(root, ".omo", "worktrees", chat.ID)
	if chat.CWD != wantCWD {
		t.Fatalf("chat CWD = %q, want isolated worktree %q", chat.CWD, wantCWD)
	}
	if _, err := os.Stat(filepath.Join(wantCWD, "tracked.txt")); err != nil {
		t.Fatalf("tracked file missing from worktree: %v", err)
	}
	if _, err := os.Stat(filepath.Join(wantCWD, "root-only.txt")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("root-only file leaked into isolated worktree: err=%v", err)
	}
}

func TestDeleteChatRemovesCleanSessionWorktreeWhenCleanupHookIsEnabled(t *testing.T) {
	f := newAuthzFixture(t)
	root := f.server.cfg.Root
	initProjectWorktreeTestRepo(t, root)
	if err := f.cursors.SetProjectHook("ws-matrix", "worktree-cleanup", true); err != nil {
		t.Fatal(err)
	}
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	worktree, err := projecthooks.CreateWorktree(t.Context(), "git", root, sessionID, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: worktree.Path,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)

	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	if _, err := os.Stat(worktree.Path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("clean session worktree survived chat deletion: %v", err)
	}
	if _, err := f.cursors.GetChat(sessionID); !errors.Is(err, cursorstore.ErrNotFound) {
		t.Fatalf("chat survived deletion: %v", err)
	}
}

func TestDeleteChatBlocksAndPreservesDirtySessionWorktree(t *testing.T) {
	f := newAuthzFixture(t)
	root := f.server.cfg.Root
	initProjectWorktreeTestRepo(t, root)
	if err := f.cursors.SetProjectHook("ws-matrix", "worktree-cleanup", true); err != nil {
		t.Fatal(err)
	}
	sessionID := "chat-1123456789abcdef0123456789abcdef"
	worktree, err := projecthooks.CreateWorktree(t.Context(), "git", root, sessionID, false)
	if err != nil {
		t.Fatal(err)
	}
	dirtyFile := filepath.Join(worktree.Path, "uncommitted.txt")
	if err := os.WriteFile(dirtyFile, []byte("keep this work"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: worktree.Path,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)

	if response.Code != http.StatusConflict {
		t.Fatalf("delete status = %d, want %d; body = %s", response.Code, http.StatusConflict, response.Body.String())
	}
	if _, err := os.Stat(dirtyFile); err != nil {
		t.Fatalf("uncommitted session work was not preserved: %v", err)
	}
	if _, err := f.cursors.GetChat(sessionID); err != nil {
		t.Fatalf("chat was deleted despite blocked worktree cleanup: %v", err)
	}
}

func TestDeleteChatSkipsWorktreeCleanupForProjectRootSession(t *testing.T) {
	f := newAuthzFixture(t)
	if err := f.cursors.SetProjectHook("ws-matrix", "worktree-cleanup", true); err != nil {
		t.Fatal(err)
	}
	sessionID := "chat-3123456789abcdef0123456789abcdef"
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)

	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
}

func TestDeleteChatLeavesSessionWorktreeWhenCleanupHookIsDisabled(t *testing.T) {
	f := newAuthzFixture(t)
	root := f.server.cfg.Root
	initProjectWorktreeTestRepo(t, root)
	sessionID := "chat-4123456789abcdef0123456789abcdef"
	worktree, err := projecthooks.CreateWorktree(t.Context(), "git", root, sessionID, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: worktree.Path,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)

	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	if _, err := os.Stat(worktree.Path); err != nil {
		t.Fatalf("disabled worktree-cleanup removed its worktree: %v", err)
	}
}

func initProjectWorktreeTestRepo(t *testing.T, root string) {
	t.Helper()
	runGit := func(args ...string) {
		t.Helper()
		command := exec.CommandContext(t.Context(), "git", args...)
		command.Dir = root
		output, err := command.CombinedOutput()
		if err != nil {
			t.Fatalf("git %v: %v: %s", args, err, output)
		}
	}
	runGit("init", "-b", "main")
	if err := os.WriteFile(filepath.Join(root, "tracked.txt"), []byte("tracked"), 0o600); err != nil {
		t.Fatal(err)
	}
	runGit("add", "tracked.txt")
	runGit("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-m", "base")
}

func TestCreateChat_InitializesWorktreeAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "worktree-init", true); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor

	response := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(
		http.MethodPost,
		"/api/workspaces/ws-matrix/chats",
		strings.NewReader(`{}`),
	))
	if response.Code != http.StatusCreated {
		t.Fatalf("create chat: status %d, body %s", response.Code, response.Body)
	}
	var chat chatResponse
	if err := json.Unmarshal(response.Body.Bytes(), &chat); err != nil {
		t.Fatalf("decode chat response: %v", err)
	}
	wantCWD := filepath.Join(f.server.cfg.Root, ".omo", "worktrees", chat.ID)
	if chat.CWD != wantCWD {
		t.Fatalf("chat CWD = %q, want isolated worktree %q", chat.CWD, wantCWD)
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("worktree worker calls = %+v, want one owner-account worktree operation", calls)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatalf("decode worktree worker args: %v", err)
	}
	var username, worktreeID, worktreeAction string
	if err := json.Unmarshal(args["username"], &username); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["worktreeId"], &worktreeID); err != nil {
		t.Fatalf("decode worktree ID: %v", err)
	}
	if err := json.Unmarshal(args["worktreeAction"], &worktreeAction); err != nil {
		t.Fatalf("decode worktree action: %v", err)
	}
	if username != account.Username || worktreeID != chat.ID || worktreeAction != string(privproto.ProjectWorktreeCreate) {
		t.Fatalf("worktree worker args username=%q id=%q action=%q, want %q, %q, and %q", username, worktreeID, worktreeAction, account.Username, chat.ID, privproto.ProjectWorktreeCreate)
	}
}

func TestDeleteChatRemovesSessionWorktreeAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "worktree-cleanup", true); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor
	sessionID := "chat-2123456789abcdef0123456789abcdef"
	worktreePath := filepath.Join(f.server.cfg.Root, ".omo", "worktrees", sessionID)
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: worktreePath,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("worktree cleanup worker calls = %+v, want one owner-account cleanup operation", calls)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatalf("decode cleanup worker args: %v", err)
	}
	var username, worktreeID, worktreeAction string
	if err := json.Unmarshal(args["username"], &username); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["worktreeId"], &worktreeID); err != nil {
		t.Fatalf("decode worktree ID: %v", err)
	}
	if err := json.Unmarshal(args["worktreeAction"], &worktreeAction); err != nil {
		t.Fatalf("decode worktree action: %v", err)
	}
	if username != account.Username || worktreeID != sessionID || worktreeAction != string(privproto.ProjectWorktreeRemove) {
		t.Fatalf("worktree cleanup worker args username=%q id=%q action=%q, want %q, %q, and %q", username, worktreeID, worktreeAction, account.Username, sessionID, privproto.ProjectWorktreeRemove)
	}
}

func TestDeleteChatPurgesArtifactsAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "artifact-purge", true); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor
	sessionID := "chat-5123456789abcdef0123456789abcdef"
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("artifact purge worker calls = %+v, want one owner-account cleanup operation", calls)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatalf("decode artifact purge worker args: %v", err)
	}
	var username, gotSessionID, action string
	var retentionDays int
	for name, target := range map[string]*string{
		"username": &username, "sessionId": &gotSessionID, "sessionAction": &action,
	} {
		if err := json.Unmarshal(args[name], target); err != nil {
			t.Fatalf("decode %s: %v", name, err)
		}
	}
	if raw := args["retentionDays"]; len(raw) > 0 {
		if err := json.Unmarshal(raw, &retentionDays); err != nil {
			t.Fatalf("decode retention days: %v", err)
		}
	}
	if username != account.Username || gotSessionID != sessionID || action != string(privproto.ProjectArtifactPurge) || retentionDays != 0 {
		t.Fatalf("artifact purge worker args username=%q session=%q action=%q retention=%d, want %q %q %q 0",
			username, gotSessionID, action, retentionDays, account.Username, sessionID, privproto.ProjectArtifactPurge)
	}
}

func TestDeleteChatPrunesMemoryAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "memory-prune", true); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor
	sessionID := "chat-7123456789abcdef0123456789abcdef"
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("memory prune worker calls = %+v, want one owner-account cleanup operation", calls)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatalf("decode memory prune worker args: %v", err)
	}
	var username, gotSessionID, action string
	for name, target := range map[string]*string{
		"username": &username, "sessionId": &gotSessionID, "sessionAction": &action,
	} {
		if err := json.Unmarshal(args[name], target); err != nil {
			t.Fatalf("decode %s: %v", name, err)
		}
	}
	if username != account.Username || gotSessionID != sessionID || action != string(privproto.ProjectMemoryPrune) {
		t.Fatalf("memory prune worker args username=%q session=%q action=%q, want %q %q %q",
			username, gotSessionID, action, account.Username, sessionID, privproto.ProjectMemoryPrune)
	}
}

func TestDeleteChatRunsVectorIndexCleanupAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "vector-index-cleanup", true); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(f.server.cfg.Root, ".senpi"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.server.cfg.Root, ".senpi", "hooks.json"), []byte(`{
  "webchat": {
    "options": {
      "vector-index-cleanup": {
        "vectorIndex": {
          "command": "vector-index-cli",
          "args": ["delete-session", "{sessionId}"]
        }
      }
    }
  }
}`), 0o600); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor
	sessionID := "chat-8123456789abcdef0123456789abcdef"
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("vector cleanup worker calls = %+v, want one owner-account cleanup operation", calls)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatalf("decode vector cleanup worker args: %v", err)
	}
	var username, gotSessionID, action string
	var vectorIndex projecthooks.VectorIndexCleanupConfig
	if err := json.Unmarshal(args["username"], &username); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionId"], &gotSessionID); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionAction"], &action); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["vectorIndex"], &vectorIndex); err != nil {
		t.Fatal(err)
	}
	if username != account.Username || gotSessionID != sessionID || action != string(privproto.ProjectVectorIndexCleanup) ||
		vectorIndex.Command != "vector-index-cli" || !slices.Equal(vectorIndex.Args, []string{"delete-session", "{sessionId}"}) {
		t.Fatalf("vector cleanup worker args username=%q session=%q action=%q config=%+v", username, gotSessionID, action, vectorIndex)
	}
}

func TestDeleteChatRunsOrphanContainerCleanupAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "orphan-reaper", true); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(f.server.cfg.Root, ".senpi"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.server.cfg.Root, ".senpi", "hooks.json"), []byte(`{
  "webchat": {
    "options": {
      "orphan-reaper": {
        "containerCleanup": {
          "command": "container-reaper",
          "args": ["stop-session", "{sessionId}"]
        }
      }
    }
  }
}`), 0o600); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor
	sessionID := "chat-9123456789abcdef0123456789abcdef"
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("orphan reaper worker calls = %+v, want one owner-account cleanup operation", calls)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatalf("decode orphan reaper worker args: %v", err)
	}
	var username, gotSessionID, action string
	var containerCleanup projecthooks.SessionCommandConfig
	if err := json.Unmarshal(args["username"], &username); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionId"], &gotSessionID); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionAction"], &action); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["containerCleanup"], &containerCleanup); err != nil {
		t.Fatal(err)
	}
	if username != account.Username || gotSessionID != sessionID || action != string(privproto.ProjectOrphanReaper) ||
		containerCleanup.Command != "container-reaper" || !slices.Equal(containerCleanup.Args, []string{"stop-session", "{sessionId}"}) {
		t.Fatalf("orphan reaper worker args username=%q session=%q action=%q config=%+v", username, gotSessionID, action, containerCleanup)
	}
}

func TestDeleteChatArchivesSessionAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "pre-delete-archive", true); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor
	sessionID := "chat-e123456789abcdef0123456789abcdef"
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("pre-delete archive worker calls = %+v, want one owner-account archive operation", calls)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatalf("decode archive worker args: %v", err)
	}
	var username, gotSessionID, action string
	var retentionDays int
	if err := json.Unmarshal(args["username"], &username); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionId"], &gotSessionID); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionAction"], &action); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["retentionDays"], &retentionDays); err != nil {
		t.Fatal(err)
	}
	if username != account.Username || gotSessionID != sessionID || action != string(privproto.ProjectPreDeleteArchive) ||
		retentionDays != projecthooks.DefaultArchiveRetentionDays {
		t.Fatalf("archive worker args username=%q session=%q action=%q retention=%d, want %q %q %q %d",
			username, gotSessionID, action, retentionDays, account.Username, sessionID,
			privproto.ProjectPreDeleteArchive, projecthooks.DefaultArchiveRetentionDays)
	}
}

func TestDeleteChatCleansLeasesAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "lease-cleanup", true); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor
	sessionID := "chat-a123456789abcdef0123456789abcdef"
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("lease cleanup worker calls = %+v, want one owner-account cleanup operation", calls)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatalf("decode lease cleanup worker args: %v", err)
	}
	var username, gotSessionID, action string
	if err := json.Unmarshal(args["username"], &username); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionId"], &gotSessionID); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionAction"], &action); err != nil {
		t.Fatal(err)
	}
	if username != account.Username || gotSessionID != sessionID || action != string(privproto.ProjectLeaseCleanup) {
		t.Fatalf("lease cleanup worker args username=%q session=%q action=%q, want %q %q %q",
			username, gotSessionID, action, account.Username, sessionID, privproto.ProjectLeaseCleanup)
	}
}

func TestDeleteChatRevokesTemporaryCredentialsAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "credential-revoke", true); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(f.server.cfg.Root, ".senpi"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.server.cfg.Root, ".senpi", "hooks.json"), []byte(`{
  "webchat": {
    "options": {
      "credential-revoke": {
        "temporaryCredentials": {
          "command": "credential-cli",
          "args": ["revoke-session", "{sessionId}"]
        }
      }
    }
  }
}`), 0o600); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor
	sessionID := "chat-c123456789abcdef0123456789abcdef"
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	calls := supervisor.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpRunProjectHooksAs {
		t.Fatalf("credential revoke worker calls = %+v, want one owner-account revocation operation", calls)
	}
	var args map[string]json.RawMessage
	if err := json.Unmarshal(calls[0].Args, &args); err != nil {
		t.Fatalf("decode credential revoke worker args: %v", err)
	}
	var username, gotSessionID, action string
	var credentialConfig projecthooks.SessionCommandConfig
	if err := json.Unmarshal(args["username"], &username); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionId"], &gotSessionID); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["sessionAction"], &action); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(args["credentialRevoke"], &credentialConfig); err != nil {
		t.Fatal(err)
	}
	if username != account.Username || gotSessionID != sessionID ||
		action != string(privproto.ProjectCredentialRevoke) || credentialConfig.Command != "credential-cli" ||
		!slices.Equal(credentialConfig.Args, []string{"revoke-session", "{sessionId}"}) {
		t.Fatalf("credential revoke worker args username=%q session=%q action=%q config=%+v", username, gotSessionID, action, credentialConfig)
	}
}

func TestDeleteChatWritesDeletionAuditAsProjectOwnerInMultiUserMode(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	if err := f.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "deletion-audit", true); err != nil {
		t.Fatal(err)
	}
	supervisor := privhelper.NewFake()
	if err := supervisor.SetResult(privproto.OpRunProjectHooksAs, projecthooks.Result{}); err != nil {
		t.Fatal(err)
	}
	f.server.supervisor = supervisor
	sessionID := "chat-f123456789abcdef0123456789abcdef"
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/ws-matrix/chats/"+sessionID, nil)
	request.SetPathValue("wsId", "ws-matrix")
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	f.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	calls := supervisor.Calls()
	if len(calls) != 2 {
		t.Fatalf("deletion audit supervisor calls = %+v, want pending and final outcomes", calls)
	}
	wantOutcomes := []string{"pending", "deleted"}
	for index, call := range calls {
		var args map[string]json.RawMessage
		if err := json.Unmarshal(call.Args, &args); err != nil {
			t.Fatalf("decode deletion audit worker args: %v", err)
		}
		var username, sessionAction string
		var audit projecthooks.SessionDeletionAudit
		if err := json.Unmarshal(args["username"], &username); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(args["sessionAction"], &sessionAction); err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(args["deletionAudit"], &audit); err != nil {
			t.Fatal(err)
		}
		if call.Op != privproto.OpRunProjectHooksAs || username != account.Username ||
			sessionAction != string(privproto.ProjectDeletionAudit) || audit.Outcome != wantOutcomes[index] {
			t.Fatalf("deletion audit call %d = op=%s username=%q action=%q outcome=%q",
				index, call.Op, username, sessionAction, audit.Outcome)
		}
	}
}

func TestPrepareProjectChatOpen_doesNotRecreate_a_missing_session_worktree(t *testing.T) {
	f := newAuthzFixture(t)
	initProjectWorktreeTestRepo(t, f.server.cfg.Root)
	if err := f.cursors.SetProjectHook("ws-matrix", "worktree-init", true); err != nil {
		t.Fatal(err)
	}
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	worktreePath := filepath.Join(f.server.cfg.Root, ".omo", "worktrees", sessionID)
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: worktreePath,
	}); err != nil {
		t.Fatal(err)
	}

	err := f.server.prepareProjectChatOpen(t.Context(), wsbridge.ProjectOpenRequest{
		ProjectID: "ws-matrix", ChatID: sessionID, UserID: "editor",
	})
	if err == nil {
		t.Fatal("opening a session with a missing worktree unexpectedly succeeded")
	}
	if _, statErr := os.Stat(worktreePath); !errors.Is(statErr, os.ErrNotExist) {
		t.Fatalf("open recreated the missing worktree path: %v", statErr)
	}
}

func TestPrepareProjectChatOpen_recovers_a_registered_session_worktree(t *testing.T) {
	f := newAuthzFixture(t)
	root := f.server.cfg.Root
	initProjectWorktreeTestRepo(t, root)
	sessionID := "chat-fedcba9876543210fedcba9876543210"
	worktree, err := projecthooks.CreateWorktree(t.Context(), "git", root, sessionID, false)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: worktree.Path,
	}); err != nil {
		t.Fatal(err)
	}

	err = f.server.prepareProjectChatOpen(t.Context(), wsbridge.ProjectOpenRequest{
		ProjectID: "ws-matrix", ChatID: sessionID, UserID: "editor",
	})
	if err != nil {
		t.Fatalf("open rejected the registered session worktree: %v", err)
	}
}
