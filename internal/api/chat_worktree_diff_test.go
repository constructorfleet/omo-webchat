package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestChatFiles_ListAndDiffUseAuthorizedChatAndAgentRoot(t *testing.T) {
	// Given a chat worktree with a committed file, a modified file, and an
	// agent task linked to that chat.
	fixture := newAuthzFixture(t)
	root := fixture.server.cfg.Root
	tracked := filepath.Join(root, "README.md")
	if err := os.WriteFile(tracked, []byte("before\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	runWorktreeGit(t, root, "init", "-q")
	runWorktreeGit(t, root, "add", "README.md")
	runWorktreeGit(t, root, "commit", "-q", "-m", "base")
	if err := os.WriteFile(tracked, []byte("after\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	taskDir := filepath.Join(root, ".omo", "senpi-task", "tasks")
	if err := os.MkdirAll(taskDir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(taskDir, "st-owned.json"), []byte(`{"task_id":"st-owned","status":"completed","parent_session_id":"chat-session"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	chat, err := fixture.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chat.DurableSessionID = "chat-session"
	if err := fixture.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	files := "/api/workspaces/ws-matrix/chats/chat-owned/files"

	// When the authorized owner opens the agent's file list and Git diff.
	sessionReq := httptest.NewRequest(http.MethodGet, files+"/list?path=.", nil)
	sessionRec := serveAs(fixture.server.Handler(), fixture.tokens["owner"], sessionReq)
	listReq := httptest.NewRequest(http.MethodGet, files+"/list?path=.&agentId=st-owned", nil)
	listRec := serveAs(fixture.server.Handler(), fixture.tokens["owner"], listReq)
	diffReq := httptest.NewRequest(http.MethodGet, files+"/diff?agentId=st-owned", nil)
	diffRec := serveAs(fixture.server.Handler(), fixture.tokens["owner"], diffReq)

	// Then the list is worktree-relative and the diff contains the real change.
	if sessionRec.Code != http.StatusOK || listRec.Code != http.StatusOK {
		t.Fatalf("session list status = %d, agent list status = %d", sessionRec.Code, listRec.Code)
	}
	var listing struct {
		Path    string     `json:"path"`
		Entries []dirEntry `json:"entries"`
	}
	if err := json.NewDecoder(listRec.Body).Decode(&listing); err != nil {
		t.Fatal(err)
	}
	foundReadme := false
	for _, entry := range listing.Entries {
		foundReadme = foundReadme || entry.Name == "README.md"
	}
	if listing.Path != "." || !foundReadme || strings.Contains(listRec.Body.String(), root) {
		t.Fatalf("worktree list = %+v", listing)
	}
	if diffRec.Code != http.StatusOK || !strings.Contains(diffRec.Body.String(), "-before") || !strings.Contains(diffRec.Body.String(), "+after") {
		t.Fatalf("worktree diff status = %d, body = %s", diffRec.Code, diffRec.Body.String())
	}
}

func TestChatFiles_RejectsUnauthorizedAgentAndAbsolutePath(t *testing.T) {
	// Given an authorized chat and an unrelated private directory.
	fixture := newAuthzFixture(t)
	root := fixture.server.cfg.Root
	cwd := filepath.Join(root, "session")
	if err := os.Mkdir(cwd, 0o700); err != nil {
		t.Fatal(err)
	}
	chatRecord, err := fixture.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chatRecord.CWD = cwd
	if err := fixture.cursors.UpdateChat(chatRecord); err != nil {
		t.Fatal(err)
	}
	chat := "/api/workspaces/ws-matrix/chats/chat-owned/files/list"
	outside := filepath.Join(t.TempDir(), "secret.txt")
	if err := os.WriteFile(outside, []byte("private"), 0o600); err != nil {
		t.Fatal(err)
	}

	// When a non-member, an unrelated agent, and an absolute path are used.
	outsider := serveAs(fixture.server.Handler(), fixture.tokens["outsider"], httptest.NewRequest(http.MethodGet, chat+"?path=.", nil))
	foreignAgent := serveAs(fixture.server.Handler(), fixture.tokens["owner"], httptest.NewRequest(http.MethodGet, chat+"?path=.&agentId=st-foreign", nil))
	foreignChat := serveAs(fixture.server.Handler(), fixture.tokens["owner"], httptest.NewRequest(http.MethodGet, strings.Replace(chat, "ws-matrix", "ws-other", 1)+"?path=.", nil))
	cwdOverride := serveAs(fixture.server.Handler(), fixture.tokens["owner"], httptest.NewRequest(http.MethodGet, chat+"?cwd="+url.QueryEscape(root), nil))
	absolute := serveAs(fixture.server.Handler(), fixture.tokens["owner"], httptest.NewRequest(http.MethodGet, chat+"?path="+url.QueryEscape(outside), nil))

	// Then each request is denied before exposing a path or file contents.
	if outsider.Code != http.StatusNotFound || foreignAgent.Code != http.StatusNotFound || foreignChat.Code != http.StatusNotFound {
		t.Fatalf("unauthorized status = %d, foreign agent status = %d, foreign chat status = %d", outsider.Code, foreignAgent.Code, foreignChat.Code)
	}
	if cwdOverride.Code != http.StatusBadRequest {
		t.Fatalf("client cwd override status = %d, body = %s", cwdOverride.Code, cwdOverride.Body.String())
	}
	if absolute.Code != http.StatusBadRequest || strings.Contains(absolute.Body.String(), "private") {
		t.Fatalf("absolute path status = %d, body = %s", absolute.Code, absolute.Body.String())
	}
}

func TestChatFiles_RequiresAuthentication(t *testing.T) {
	// Given a protected chat file route.
	fixture := newAuthzFixture(t)
	request := httptest.NewRequest(http.MethodGet, "/api/workspaces/ws-matrix/chats/chat-owned/files/list?path=.", nil)
	response := httptest.NewRecorder()

	// When no session cookie is provided.
	fixture.server.Handler().ServeHTTP(response, request)

	// Then the route rejects the request before reading the worktree.
	if response.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated status = %d, body = %s", response.Code, response.Body.String())
	}
}

func runWorktreeGit(t *testing.T, root string, args ...string) {
	t.Helper()
	command := exec.Command("git", append([]string{"-C", root}, args...)...)
	command.Env = append(os.Environ(),
		"GIT_MASTER=1",
		"GIT_CONFIG_NOSYSTEM=1",
		"GIT_CONFIG_GLOBAL="+os.DevNull,
		"GIT_AUTHOR_NAME=Test",
		"GIT_AUTHOR_EMAIL=test@example.invalid",
		"GIT_COMMITTER_NAME=Test",
		"GIT_COMMITTER_EMAIL=test@example.invalid",
	)
	if output, err := command.CombinedOutput(); err != nil {
		t.Fatalf("git %s: %v: %s", strings.Join(args, " "), err, output)
	}
}
