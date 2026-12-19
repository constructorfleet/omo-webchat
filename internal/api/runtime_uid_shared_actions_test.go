//go:build runtimeqa && linux

package api

import (
	"encoding/json"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

type runtimeUIDPrivateChat struct {
	chat cursorstore.Chat
	ws   *runtimeUIDWebSocket
}

func (h *runtimeUIDSharedQA) verifyStartupACLReplay(t *testing.T) {
	t.Helper()
	control := runtimeUIDGet(t, h.bobClient,
		h.base+"/api/workspaces/"+h.actors.shared+"/fs/read?path=shared-control.txt")
	if control.Status != 200 || !strings.Contains(control.Body, "shared-control") {
		t.Fatalf("Bob cannot read shared content after startup ACL replay: HTTP %d %s", control.Status, control.Body)
	}
	h.assertPrivateRuntimeHidden(t, h.actors.shared)
}

func (h *runtimeUIDSharedQA) createPrivateChat(t *testing.T) runtimeUIDPrivateChat {
	t.Helper()
	chat := h.createActorChat(t, h.aliceClient, h.actors.legacy, `{}`)
	if chat.Mode != cursorstore.ChatModeIsolated || chat.CreatedBy != h.actors.alice {
		t.Fatalf("default chat mode/owner = %q/%q", chat.Mode, chat.CreatedBy)
	}
	ws, ready := openRuntimeUIDWebSocket(t, h.aliceClient, h.base, h.actors.legacy, chat.ID)
	if ready["resumed"] != false {
		t.Fatalf("new private chat unexpectedly resumed: %#v", ready)
	}
	h.model.queue(t, "alice-private-history", "printf private-history-canary", "", "private history canary")
	sendRuntimeUIDPrompt(t, ws, chat.ID, "alice-private-history", "alice-private-history: write a private history canary")
	if output := waitRuntimeUIDModelToolResult(t, h.model, "alice-private-history"); !strings.Contains(output, "private-history-canary") {
		t.Fatalf("Alice's private engine did not run the history canary: %s", output)
	}
	privateWork := `set -e
printf 'private-dirty-canary\n' > private-dirty-canary.txt
printf 'base\n' > private-conflict.txt
git add private-conflict.txt
base=$(git rev-parse :private-conflict.txt)
printf 'ours\n' > private-conflict.txt
ours=$(git hash-object -w private-conflict.txt)
theirs=$(printf 'theirs\n' | git hash-object -w --stdin)
printf '0 0000000000000000000000000000000000000000\tprivate-conflict.txt\n100644 %s 1\tprivate-conflict.txt\n100644 %s 2\tprivate-conflict.txt\n100644 %s 3\tprivate-conflict.txt\n' "$base" "$ours" "$theirs" | git update-index --index-info
git status --porcelain
git ls-files -u -- private-conflict.txt`
	h.model.queue(t, "alice-private-dirty", privateWork, "", "Alice's dirty and unmerged private runtime")
	sendRuntimeUIDPrompt(t, ws, chat.ID, "alice-private-dirty", "alice-private-dirty: preserve private dirty and unmerged work")
	privateOutput := waitRuntimeUIDModelToolResult(t, h.model, "alice-private-dirty")
	if !strings.Contains(privateOutput, "?? private-dirty-canary.txt") ||
		strings.Count(privateOutput, "private-conflict.txt") != 3 {
		t.Fatalf("Alice's private runtime did not retain dirty and unmerged work: %s", privateOutput)
	}
	cursors, err := cursorstore.Open(filepath.Join(h.root, "state", "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	h.cursors = cursors
	persisted, err := cursors.GetChat(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	if persisted.DurableSessionID == "" || persisted.SessionFile == "" {
		t.Fatalf("private native history identity was not persisted: %+v", persisted)
	}
	h.privateSessionFile = persisted.SessionFile
	h.privateCWD = persisted.CWD
	h.privateDirtyPath = filepath.Join(persisted.CWD, "private-dirty-canary.txt")
	h.privateConflictPath = filepath.Join(persisted.CWD, "private-conflict.txt")
	return runtimeUIDPrivateChat{chat: persisted, ws: ws}
}

func (h *runtimeUIDSharedQA) verifyPrivateAccessAndCleanup(t *testing.T, private runtimeUIDPrivateChat) {
	t.Helper()
	paths := []string{
		"/api/workspaces/" + h.actors.legacy + "/chats/" + private.chat.ID + "/files/list",
		"/api/workspaces/" + h.actors.legacy + "/chats/" + private.chat.ID + "/media",
		"/api/workspaces/" + h.actors.legacy + "/chats/" + private.chat.ID + "/history?session=private&before=entry",
	}
	for _, path := range paths {
		result := runtimeUIDGet(t, h.bobClient, h.base+path)
		if result.Status != 404 {
			t.Errorf("Bob read Alice's private chat at %s: HTTP %d %s", path, result.Status, result.Body)
		}
	}
	ws := connectRuntimeUIDWebSocket(t, h.bobClient, h.base)
	ws.send(t, map[string]any{"type": "chat.create", "wsId": h.actors.legacy, "chatId": private.chat.ID})
	if denied := ws.nextEither(t, "ready", "error"); denied["type"] != "error" || denied["code"] != "no_workspace" {
		t.Fatalf("Bob opened Alice's private chat before workspace membership: %#v", denied)
	}
	homeCanary := os.Getenv("QA_ALICE_HOME_CANARY")
	if homeCanary == "" {
		t.Fatal("QA_ALICE_HOME_CANARY is required for the private-home probe")
	}
	home := runtimeUIDGet(t, h.bobClient, h.base+"/api/me/home/fs/read?path="+url.QueryEscape(homeCanary))
	if home.Status != 403 || strings.Contains(home.Body, "private-home-canary") {
		t.Fatalf("Bob read Alice's private home through self-scoped home files: HTTP %d %s", home.Status, home.Body)
	}
}

func (h *runtimeUIDSharedQA) addBobToProjects(t *testing.T) {
	t.Helper()
	legacy := runtimeUIDPost(t, h.aliceClient, "POST",
		h.base+"/api/workspaces/"+h.actors.legacy+"/members",
		`{"userId":"`+h.actors.bob+`","role":"editor"}`)
	if legacy.Status != 201 {
		t.Fatalf("add Bob to legacy workspace = HTTP %d %s", legacy.Status, legacy.Body)
	}

	teamControl := runtimeUIDGet(t, h.bobClient,
		h.base+"/api/workspaces/"+h.actors.team+"/fs/read?path=shared-control.txt")
	if teamControl.Status != 404 {
		t.Fatalf("Bob could read team workspace before joining its team: HTTP %d %s", teamControl.Status, teamControl.Body)
	}
	created := runtimeUIDPost(t, h.aliceClient, "POST", h.base+"/api/teams", `{"name":"Runtime QA"}`)
	if created.Status != 201 {
		t.Fatalf("create team = HTTP %d %s", created.Status, created.Body)
	}
	var team struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal([]byte(created.Body), &team); err != nil || team.ID == "" {
		t.Fatalf("created team identity = %s, %v", created.Body, err)
	}
	h.teamID = team.ID
	grant := runtimeUIDPost(t, h.aliceClient, "POST",
		h.base+"/api/workspaces/"+h.actors.team+"/teams",
		`{"teamId":"`+team.ID+`","role":"editor"}`)
	if grant.Status != 201 {
		t.Fatalf("grant team editor on team workspace = HTTP %d %s", grant.Status, grant.Body)
	}
	member := runtimeUIDPost(t, h.aliceClient, "POST",
		h.base+"/api/teams/"+team.ID+"/members/"+h.actors.bob,
		`{"role":"member"}`)
	if member.Status != 201 {
		t.Fatalf("add Bob to ACL replay team = HTTP %d %s", member.Status, member.Body)
	}
}

func (h *runtimeUIDSharedQA) verifyACLReplayAndPrivateIsolation(t *testing.T, private runtimeUIDPrivateChat) {
	t.Helper()
	for _, workspace := range []struct{ id, control string }{
		{h.actors.shared, "shared-control"},
		{h.actors.legacy, "legacy-control"},
		{h.actors.team, "team-control"},
	} {
		control := runtimeUIDGet(t, h.bobClient,
			h.base+"/api/workspaces/"+workspace.id+"/fs/read?path=shared-control.txt")
		if control.Status != 200 || !strings.Contains(control.Body, workspace.control) {
			t.Fatalf("Bob cannot read control in %s after ACL replay: HTTP %d %s", workspace.id, control.Status, control.Body)
		}
		h.assertPrivateRuntimeHidden(t, workspace.id)
	}
	privateChat := runtimeUIDGet(t, h.bobClient,
		h.base+"/api/workspaces/"+h.actors.legacy+"/chats/"+private.chat.ID+"/files/list")
	if privateChat.Status != 404 {
		t.Fatalf("Bob read Alice's private chat after workspace membership: HTTP %d %s", privateChat.Status, privateChat.Body)
	}
	ws := connectRuntimeUIDWebSocket(t, h.bobClient, h.base)
	ws.send(t, map[string]any{"type": "chat.create", "wsId": h.actors.legacy, "chatId": private.chat.ID})
	if denied := ws.nextEither(t, "ready", "error"); denied["type"] != "error" || denied["code"] != "no_chat" {
		t.Fatalf("Bob opened Alice's private chat after workspace membership: %#v", denied)
	}
	var aliceInventory struct {
		Items []struct {
			Record struct {
				Profile struct {
					ChatID string `json:"chatId"`
				} `json:"profile"`
			} `json:"record"`
			Revision      string `json:"revision"`
			Active        bool   `json:"active"`
			CleanupSafe   bool   `json:"cleanupSafe"`
			LivenessKnown bool   `json:"livenessKnown"`
		} `json:"items"`
	}
	aliceRetained := runtimeUIDGet(t, h.aliceClient, h.base+"/api/runtime/retained")
	if aliceRetained.Status != 200 || json.Unmarshal([]byte(aliceRetained.Body), &aliceInventory) != nil {
		t.Fatalf("Alice retained-work inventory = HTTP %d %s", aliceRetained.Status, aliceRetained.Body)
	}
	var privateItem *struct {
		Record struct {
			Profile struct {
				ChatID string `json:"chatId"`
			} `json:"profile"`
		} `json:"record"`
		Revision      string `json:"revision"`
		Active        bool   `json:"active"`
		CleanupSafe   bool   `json:"cleanupSafe"`
		LivenessKnown bool   `json:"livenessKnown"`
	}
	for i := range aliceInventory.Items {
		if aliceInventory.Items[i].Record.Profile.ChatID == private.chat.ID {
			privateItem = &aliceInventory.Items[i]
			break
		}
	}
	if privateItem == nil || !privateItem.Active || privateItem.CleanupSafe || !privateItem.LivenessKnown {
		t.Fatalf("Alice's private dirty runtime was not reported active and unsafe to clean: %+v", privateItem)
	}
	bobRetained := runtimeUIDGet(t, h.bobClient, h.base+"/api/runtime/retained")
	if bobRetained.Status != 200 || strings.Contains(bobRetained.Body, private.chat.ID) ||
		strings.Contains(bobRetained.Body, h.privateCWD) || strings.Contains(bobRetained.Body, "private-dirty-canary") {
		t.Fatalf("Bob's retained-work inventory exposed Alice's private runtime: HTTP %d %s", bobRetained.Status, bobRetained.Body)
	}
	bobCleanup := runtimeUIDPost(t, h.bobClient, "POST",
		h.base+"/api/runtime/retained/"+private.chat.ID+"/cleanup", `{"revision":"foreign-runtime"}`)
	if bobCleanup.Status != http.StatusNotFound {
		t.Fatalf("Bob cleaned or discovered Alice's private runtime: HTTP %d %s", bobCleanup.Status, bobCleanup.Body)
	}
	aliceCleanup := runtimeUIDPost(t, h.aliceClient, "POST",
		h.base+"/api/runtime/retained/"+private.chat.ID+"/cleanup",
		`{"revision":"`+privateItem.Revision+`"}`)
	if aliceCleanup.Status != http.StatusConflict || !strings.Contains(aliceCleanup.Body, "runtime contains retained work") {
		t.Fatalf("Alice's dirty/unmerged active runtime cleanup = HTTP %d %s", aliceCleanup.Status, aliceCleanup.Body)
	}
	privateFile := runtimeUIDGet(t, h.aliceClient,
		h.base+"/api/workspaces/"+h.actors.legacy+"/chats/"+private.chat.ID+"/files/read?path=private-dirty-canary.txt")
	if privateFile.Status != 200 || !strings.Contains(privateFile.Body, "private-dirty-canary") {
		t.Fatalf("Alice's dirty private work disappeared after rejected cleanup: HTTP %d %s", privateFile.Status, privateFile.Body)
	}
	private.ws.close(t)
}

func (h *runtimeUIDSharedQA) retryTeamWorkspaceAndVerifyACL(t *testing.T) {
	t.Helper()
	result := runtimeUIDPost(t, h.aliceClient, "POST",
		h.base+"/api/workspaces/"+h.actors.team+"/provision", "")
	if result.Status != 202 {
		t.Fatalf("retry team project provisioning = HTTP %d %s", result.Status, result.Body)
	}
	deadline := time.NewTimer(30 * time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for {
		workspaces := runtimeUIDGet(t, h.aliceClient, h.base+"/api/workspaces")
		if workspaces.Status != 200 {
			t.Fatalf("list workspaces after retry = HTTP %d %s", workspaces.Status, workspaces.Body)
		}
		var rows []workspaceResponse
		if err := json.Unmarshal([]byte(workspaces.Body), &rows); err != nil {
			t.Fatal(err)
		}
		for _, row := range rows {
			if row.ID == h.actors.team && row.Status == string(identity.ProjectProvisioningReady) {
				control := runtimeUIDGet(t, h.bobClient,
					h.base+"/api/workspaces/"+h.actors.team+"/fs/read?path=shared-control.txt")
				if control.Status != 200 || !strings.Contains(control.Body, "team-control") {
					t.Fatalf("Bob lost team control after project retry: HTTP %d %s", control.Status, control.Body)
				}
				h.assertPrivateRuntimeHidden(t, h.actors.team)
				return
			}
		}
		select {
		case <-t.Context().Done():
			t.Fatal(t.Context().Err())
		case <-deadline.C:
			t.Fatal("team workspace did not return to ready after retry")
		case <-ticker.C:
		}
	}
}

func (h *runtimeUIDSharedQA) assertPrivateRuntimeHidden(t *testing.T, workspace string) {
	t.Helper()
	result := runtimeUIDGet(t, h.bobClient,
		h.base+"/api/workspaces/"+workspace+"/fs/read?path=.omo%2Fwebchat-runtime%2Fqa-private-canary.txt")
	if result.Status != 404 || strings.Contains(result.Body, "private-runtime-canary") {
		t.Fatalf("Bob read private runtime content through project files: workspace=%s HTTP %d %s",
			workspace, result.Status, result.Body)
	}
}

func (h *runtimeUIDSharedQA) openSharedChat(t *testing.T) cursorstore.Chat {
	t.Helper()
	chat := h.createActorChat(t, h.aliceClient, h.actors.shared, `{"mode":"shared"}`)
	h.sharedChatID = chat.ID
	return chat
}

func (h *runtimeUIDSharedQA) verifyBobRunsOnBobEngine(t *testing.T, chat cursorstore.Chat) {
	t.Helper()
	aliceWS, aliceReady := openRuntimeUIDWebSocket(t, h.aliceClient, h.base, h.actors.shared, chat.ID)
	aliceSession, _ := aliceReady["piSessionId"].(string)
	if aliceSession == "" {
		t.Fatalf("Alice did not receive her native shared-session identity: %#v", aliceReady)
	}
	h.aliceSharedSession = aliceSession
	h.model.queue(t, "alice-initial", "id -u", "", "alice initial turn")
	sendRuntimeUIDPrompt(t, aliceWS, chat.ID, "alice-initial", "alice-initial: establish Alice's actor session")
	if output := waitRuntimeUIDModelToolResult(t, h.model, "alice-initial"); !strings.Contains(output, strconv.Itoa(h.accounts[h.actors.alice].UID)) {
		t.Fatalf("Alice tool ran under the wrong UID: %s", output)
	}
	aliceWS.close(t)

	bobWS, bobReady := openRuntimeUIDWebSocket(t, h.bobClient, h.base, h.actors.shared, chat.ID)
	defer bobWS.close(t)
	if bobReady["piSessionId"] != nil {
		t.Fatalf("Bob inherited Alice's native shared-session identity: %#v", bobReady)
	}
	canary := os.Getenv("QA_SHARED_PRIVATE_CANARY")
	if canary == "" {
		t.Fatal("QA_SHARED_PRIVATE_CANARY is required for the unregistered private-path probe")
	}
	if h.privateSessionFile == "" {
		t.Fatal("Alice's private native session path is required for the home-history probe")
	}
	legacyControl := filepath.Join(h.root, "projects", "legacy", "shared-control.txt")
	teamControl := filepath.Join(h.root, "projects", "team", "shared-control.txt")
	privatePaths := []string{
		os.Getenv("QA_SHARED_PRIVATE_CANARY"),
		os.Getenv("QA_LEGACY_PRIVATE_CANARY"),
		os.Getenv("QA_TEAM_PRIVATE_CANARY"),
		h.privateSessionFile,
		os.Getenv("QA_ALICE_HOME_CANARY"),
	}
	command := "id -u; cat shared-control.txt; cat " + strconv.Quote(legacyControl) +
		"; cat " + strconv.Quote(teamControl)
	for _, path := range privatePaths {
		if path == "" {
			t.Fatal("all project and home private canary paths are required")
		}
		command += "; cat " + strconv.Quote(path) + " 2>&1"
	}
	h.model.queue(t, "bob-private-probe", command, "", "Bob's isolated shared turn")
	sendRuntimeUIDPrompt(t, bobWS, chat.ID, "bob-private-probe", "bob-private-probe: inspect shared and private canaries")
	output := waitRuntimeUIDModelToolResult(t, h.model, "bob-private-probe")
	if !strings.Contains(output, strconv.Itoa(h.accounts[h.actors.bob].UID)) ||
		!strings.Contains(output, "shared-control") ||
		!strings.Contains(output, "legacy-control") ||
		!strings.Contains(output, "team-control") ||
		strings.Contains(output, "private-runtime-canary") ||
		strings.Contains(output, "private-history-canary") {
		t.Fatalf("Bob engine UID/shared/private boundary = %q", output)
	}
	bobWS.nextMatching(t, 90*time.Second, func(frame map[string]any) bool {
		revision, ok := frame["revision"].(float64)
		return frame["type"] == "shared.projection" && ok && revision >= 2
	})
	for _, frame := range bobWS.seen {
		if frame["type"] != "shared.projection" {
			continue
		}
		raw, err := json.Marshal(frame)
		if err != nil {
			t.Fatal(err)
		}
		for _, path := range privatePaths {
			if strings.Contains(string(raw), path) {
				t.Fatalf("Bob's shared projection exposed private path %s: %s", path, raw)
			}
		}
		if strings.Contains(string(raw), "private-runtime-canary") ||
			strings.Contains(string(raw), "private-history-canary") ||
			strings.Contains(string(raw), "private-home-canary") ||
			strings.Contains(string(raw), "private-dirty-canary") {
			t.Fatalf("Bob's shared projection exposed private content: %s", raw)
		}
	}
	commitCommand := "id -u; printf 'bob-shared-result\\n' > shared-result.txt; git add shared-result.txt; " +
		"git -c user.name=Bob -c user.email=bob@example.com commit -qm 'Bob shared result'; " +
		"printf 'shared-result-commit=%s\\n' \"$(git rev-parse HEAD)\""
	h.model.queue(t, "bob-shared-commit", commitCommand, "shared-result-commit=", "Bob committed a shared result")
	sendRuntimeUIDPrompt(t, bobWS, chat.ID, "bob-shared-commit", "bob-shared-commit: commit an explicit shared result")
	commitOutput := waitRuntimeUIDModelToolResult(t, h.model, "bob-shared-commit")
	if !strings.Contains(commitOutput, strconv.Itoa(h.accounts[h.actors.bob].UID)) ||
		!strings.Contains(commitOutput, "shared-result-commit=") {
		t.Fatalf("Bob's shared commit did not run as Bob or return a commit identity: %q", commitOutput)
	}
	h.sharedCommit = strings.TrimSpace(qaGit(t, h.workspace, "rev-parse", "HEAD"))
	if h.sharedCommit == "" || h.sharedCommit == strings.TrimSpace(h.sharedHead) {
		t.Fatalf("Bob's shared commit did not advance shared Git: before=%q after=%q", h.sharedHead, h.sharedCommit)
	}
}

func (h *runtimeUIDSharedQA) verifyAliceReturnsToHerNativeSession(t *testing.T, chat cursorstore.Chat) {
	t.Helper()
	aliceWS, ready := openRuntimeUIDWebSocket(t, h.aliceClient, h.base, h.actors.shared, chat.ID)
	defer aliceWS.close(t)
	sessionID, _ := ready["piSessionId"].(string)
	if sessionID == "" || sessionID != h.aliceSharedSession {
		t.Fatalf("Alice did not return to her original native session: before=%q after=%q frame=%#v", h.aliceSharedSession, sessionID, ready)
	}
	command := "id -u; git rev-parse HEAD; cat shared-result.txt"
	h.model.queue(t, "alice-return", command, h.sharedCommit, "Alice read Bob's shared commit")
	sendRuntimeUIDPrompt(t, aliceWS, chat.ID, "alice-return", "alice-return: resume Alice's shared session")
	output := waitRuntimeUIDModelToolResult(t, h.model, "alice-return")
	if !strings.Contains(output, strconv.Itoa(h.accounts[h.actors.alice].UID)) ||
		!strings.Contains(output, h.sharedCommit) ||
		!strings.Contains(output, "bob-shared-result") {
		t.Fatalf("Alice's return turn did not read Bob's shared commit under Alice's UID: %s", output)
	}
}

func (h *runtimeUIDSharedQA) verifyRevokedQueueNeverExecutes(t *testing.T, chat cursorstore.Chat) {
	t.Helper()
	barrier, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer barrier.Close()
	host, portText, err := net.SplitHostPort(barrier.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatal(err)
	}
	command := "node -e " + strconv.Quote(
		`const net=require("node:net");const s=net.createConnection({host:`+
			strconv.Quote(host)+`,port:`+strconv.Itoa(port)+`});s.once("connect",()=>process.stdout.write("ready\n"));s.once("data",()=>s.end());`,
	)
	h.model.queue(t, "alice-revocation-barrier", command, "", "Alice barrier released")
	aliceWS, _ := openRuntimeUIDWebSocket(t, h.aliceClient, h.base, h.actors.shared, chat.ID)
	defer aliceWS.close(t)
	sendRuntimeUIDPrompt(t, aliceWS, chat.ID, "alice-revocation-barrier", "alice-revocation-barrier: wait at tool barrier")
	accepted := make(chan net.Conn, 1)
	acceptErr := make(chan error, 1)
	go func() {
		conn, err := barrier.Accept()
		if err != nil {
			acceptErr <- err
			return
		}
		accepted <- conn
	}()
	var toolConn net.Conn
	select {
	case toolConn = <-accepted:
	case err := <-acceptErr:
		t.Fatal(err)
	case <-time.After(60 * time.Second):
		t.Fatal("Alice did not reach the revocation tool barrier")
	}
	defer toolConn.Close()
	if err := toolConn.SetReadDeadline(time.Now().Add(15 * time.Second)); err != nil {
		t.Fatal(err)
	}
	readyLine := make([]byte, len("ready\n"))
	if _, err := io.ReadFull(toolConn, readyLine); err != nil || string(readyLine) != "ready\n" {
		t.Fatalf("Alice tool barrier signal %q: %v", readyLine, err)
	}
	if err := toolConn.SetReadDeadline(time.Time{}); err != nil {
		t.Fatal(err)
	}

	bobWS, _ := openRuntimeUIDWebSocket(t, h.bobClient, h.base, h.actors.shared, chat.ID)
	defer bobWS.close(t)
	h.model.queue(t, "bob-revoked", "printf bob-must-not-run", "", "Bob's queued request")
	sendRuntimeUIDPrompt(t, bobWS, chat.ID, "bob-revoked", "bob-revoked: queue before revocation")
	bobWS.nextMatching(t, 30*time.Second, func(frame map[string]any) bool {
		if frame["type"] != "shared.queue" {
			return false
		}
		actions, _ := frame["actions"].([]any)
		for _, value := range actions {
			action, _ := value.(map[string]any)
			if action["requestId"] == "bob-revoked" && action["state"] == "queued" {
				return true
			}
		}
		return false
	})
	removed := runtimeUIDPost(t, h.aliceClient, "DELETE",
		h.base+"/api/workspaces/"+h.actors.shared+"/members/user%3A"+url.PathEscape(h.actors.bob), "")
	if removed.Status != 204 {
		t.Fatalf("revoke Bob during queued turn = HTTP %d %s", removed.Status, removed.Body)
	}
	if _, err := toolConn.Write([]byte("release")); err != nil {
		t.Fatal(err)
	}
	waitRuntimeUIDModelToolResult(t, h.model, "alice-revocation-barrier")
	bobWS.nextMatching(t, 30*time.Second, func(frame map[string]any) bool {
		if frame["type"] != "shared.queue" {
			return false
		}
		actions, _ := frame["actions"].([]any)
		for _, value := range actions {
			action, _ := value.(map[string]any)
			if action["requestId"] == "bob-revoked" && action["state"] == "cancelled" {
				return true
			}
		}
		return false
	})
	for _, request := range h.model.requests(t) {
		if request.ScriptID == "bob-revoked" {
			t.Fatalf("revoked Bob request reached the fake provider: %+v", request)
		}
	}
	bobWS.close(t)
	reconnected := connectRuntimeUIDWebSocket(t, h.bobClient, h.base)
	reconnected.send(t, map[string]any{"type": "chat.create", "wsId": h.actors.shared, "chatId": chat.ID})
	if denied := reconnected.nextEither(t, "ready", "error"); denied["type"] != "error" || denied["code"] != "no_workspace" {
		t.Fatalf("revoked Bob reattached to the shared chat: %#v", denied)
	}
}

func (h *runtimeUIDSharedQA) deleteBobAndVerifyUIDRetirement(t *testing.T) {
	t.Helper()
	result := runtimeUIDPost(t, h.aliceClient, "DELETE", h.base+"/api/admin/users/"+h.actors.bob, "{}")
	if result.Status != 204 {
		t.Fatalf("delete Bob through admin API = HTTP %d %s", result.Status, result.Body)
	}
	afterRetirement := runtimeUIDGet(t, h.bobClient, h.base+"/api/workspaces/"+h.actors.shared+"/fs/read?path=shared-control.txt")
	if afterRetirement.Status != http.StatusUnauthorized ||
		strings.Contains(afterRetirement.Body, "shared-control") ||
		strings.Contains(afterRetirement.Body, "private-runtime-canary") {
		t.Fatalf("retired Bob retained API access: HTTP %d %s", afterRetirement.Status, afterRetirement.Body)
	}
	h.q.stop()
	if h.sharedCommit == "" {
		t.Fatal("Bob's committed shared result was not recorded")
	}
	if head := strings.TrimSpace(qaGit(t, h.workspace, "rev-parse", "HEAD")); head != h.sharedCommit {
		t.Fatalf("shared workspace commit changed after actor turns: expected=%q got=%q", h.sharedCommit, head)
	}
	if status := strings.TrimSpace(qaGit(t, h.workspace, "status", "--porcelain")); status != "" {
		t.Fatalf("shared workspace has source changes after actor lifecycle: %s", status)
	}
	identities, err := openIdentityStore(filepath.Join(h.root, "state", "identity-v1.json"), h.cursors)
	if err != nil {
		t.Fatal(err)
	}
	deleted, ok := identities.Account(h.actors.bob)
	if !ok || !deleted.Deleted {
		t.Fatalf("Bob account mapping was not retired: %+v exists=%v", deleted, ok)
	}
	h.accounts[h.actors.bob] = deleted
	manager, err := accounts.New(identities, h.supervisor, runtimeUIDBaseConfig(
		h.root, os.Getenv("WORKSPACE_RUNTIME_SUPERVISOR_SOCKET"), h.actors,
	), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	charlie, err := manager.Provision(t.Context(), h.actors.charlie)
	if err != nil {
		t.Fatal(err)
	}
	if charlie.UID == deleted.UID {
		t.Fatalf("retired Bob UID %d was reused for Charlie", charlie.UID)
	}
	h.identities = identities
	h.accounts[h.actors.charlie] = charlie
}

func (h *runtimeUIDSharedQA) writeVerificationReceipt(t *testing.T) {
	t.Helper()
	qaJSON(t, filepath.Join(h.evidence, "runtime-uid-shared-lifecycle.json"), map[string]any{
		"actors": map[string]any{
			"alice":   h.accounts[h.actors.alice],
			"bob":     h.accounts[h.actors.bob],
			"charlie": h.accounts[h.actors.charlie],
		},
		"sharedWorkspace":     h.actors.shared,
		"legacyWorkspace":     h.actors.legacy,
		"teamWorkspace":       h.actors.team,
		"teamID":              h.teamID,
		"sharedChat":          h.sharedChatID,
		"aliceSession":        h.aliceSharedSession,
		"privateSessionFile":  h.privateSessionFile,
		"privateRuntimeCWD":   h.privateCWD,
		"privateDirtyPath":    h.privateDirtyPath,
		"privateConflictPath": h.privateConflictPath,
		"sharedBaseCommit":    strings.TrimSpace(h.sharedHead),
		"sharedGitCommit":     h.sharedCommit,
		"providerRequests":    h.model.requests(t),
	})
}

func (h *runtimeUIDSharedQA) createActorChat(t *testing.T, client *http.Client, workspace, body string) cursorstore.Chat {
	t.Helper()
	result := runtimeUIDPost(t, client, "POST", h.base+"/api/workspaces/"+workspace+"/chats", body)
	if result.Status != 201 {
		t.Fatalf("create chat in %s = HTTP %d %s", workspace, result.Status, result.Body)
	}
	var response chatResponse
	if err := json.Unmarshal([]byte(result.Body), &response); err != nil {
		t.Fatal(err)
	}
	cursors, err := cursorstore.Open(filepath.Join(h.root, "state", "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	h.cursors = cursors
	chat, err := cursors.GetChat(response.ID)
	if err != nil {
		t.Fatal(err)
	}
	return chat
}

func sendRuntimeUIDPrompt(t *testing.T, ws *runtimeUIDWebSocket, chatID, requestID, message string) {
	t.Helper()
	ws.send(t, map[string]any{
		"type": "chat.send", "sessionId": chatID, "requestId": requestID,
		"run": map[string]any{"kind": "prompt", "message": message},
	})
	ws.nextMatching(t, 45*time.Second, func(frame map[string]any) bool {
		return frame["type"] == "ack" && frame["requestId"] == requestID
	})
}

func runtimeUIDPort(t *testing.T) int {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	_, portText, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(portText)
	if err != nil {
		t.Fatal(err)
	}
	return port
}

func waitRuntimeUIDModelToolResult(t *testing.T, model *runtimeUIDFakeModel, scriptID string) string {
	t.Helper()
	deadline := time.NewTimer(90 * time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		for _, request := range model.requests(t) {
			if request.ScriptID == scriptID && len(request.ToolResult) != 0 {
				return strings.Join(request.ToolResult, "\n")
			}
		}
		select {
		case <-t.Context().Done():
			t.Fatal(t.Context().Err())
		case <-deadline.C:
			t.Fatalf("fake model did not receive tool result for %s", scriptID)
		case <-ticker.C:
		}
	}
}
