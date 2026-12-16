package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

// TestPrivateChatQA exercises the real HTTP router and WebSocket bridge. Only
// the downstream engine is the repository's wire-level RPC fixture; this is
// an application authorization proof, not a dropped-UID/runtime-root proof.
func TestPrivateChatQA(t *testing.T) {
	// Given
	address := ""
	if raw := os.Getenv("WORKSPACE_RUNTIME_QA_BASE_URL"); raw != "" {
		base, err := url.Parse(raw)
		if err != nil || base.Scheme != "http" || base.Hostname() != "127.0.0.1" {
			t.Fatal("QA requires a loopback HTTP URL")
		}
		address = base.Host
	}
	evidence := os.Getenv("WORKSPACE_RUNTIME_QA_EVIDENCE")
	if evidence == "" {
		evidence = t.TempDir()
	}
	f := newWSAuthzFixtureAt(t, address)
	f.server.cfg.MultiUser = true
	if err := f.identities.PutUser(identity.User{ID: "peer"}); err != nil {
		t.Fatal(err)
	}
	if err := f.identities.PutGrant(identity.Grant{ProjectID: "ws-matrix", Principal: "user:peer", Role: identity.RoleEditor}); err != nil {
		t.Fatal(err)
	}
	token, err := f.server.sessions.Create(t.Context(), "peer")
	if err != nil {
		t.Fatal(err)
	}
	f.tokens["peer"] = token
	for _, actor := range []string{"owner", "editor", "peer", "follower"} {
		provisionAgentHome(t, f.identities, actor, filepath.Join(f.cursors.StateDir(), "homes", actor))
	}
	chat, err := f.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = cursorstore.ChatModeIsolated
	chat.CWD = filepath.Join(f.cursors.StateDir(), ".omo", "webchat-runtime", "v1", "editor", chat.ID, "generations", "one", "worktrees", "primary")
	if err := os.MkdirAll(chat.CWD, 0o700); err != nil {
		t.Fatal(err)
	}
	privatePath := filepath.Join(chat.CWD, "canary.txt")
	if err := os.WriteFile(privatePath, []byte("private-canary"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.cursors.StateDir(), "public.txt"), []byte("public-canary"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	q := &privateQAWire{t: t, fixture: f, evidence: evidence}
	t.Cleanup(q.save)
	q.paths("before")
	owner := q.connect("editor")

	// When: the creator operates the private chat through the actual socket.
	owner.send(map[string]any{"type": "chat.create", "wsId": "ws-matrix", "chatId": chat.ID})
	owner.frames.next(t, "ready")
	owner.send(map[string]any{"type": "chat.send", "sessionId": chat.ID, "requestId": "owner-prompt", "run": map[string]any{"kind": "prompt", "message": "private prompt"}})
	owner.frames.next(t, "run.done")
	shared, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	shared.DurableSessionID = "shared-visible"
	if err := f.cursors.UpdateChat(shared); err != nil {
		t.Fatal(err)
	}
	f.server.manager.ApplyDaemonSessions([]session.DaemonSession{{DurableSessionID: shared.DurableSessionID, Status: "running"}})
	// Then: the owner can read their files; other project roles cannot discover
	// or address the chat, even through project/global filesystem paths.
	if response := q.get("editor", "/api/workspaces/ws-matrix/chats/"+chat.ID+"/files/read?path=canary.txt"); response.Status != 200 || !strings.Contains(response.Body, "private-canary") {
		t.Fatalf("owner file = %+v", response)
	}
	for _, actor := range []string{"peer", "owner", "follower", "admin"} {
		for _, path := range []string{"/api/workspaces", "/api/workspaces/ws-matrix/sessions", "/api/sessions/live"} {
			response := q.get(actor, path)
			if response.Status != 200 || strings.Contains(response.Body, `"chat-editor"`) {
				t.Fatalf("private catalog = %+v", response)
			}
			if path == "/api/workspaces" && !strings.Contains(response.Body, `"chat-owned"`) {
				t.Fatalf("shared chat hidden: %+v", response)
			}
			if path == "/api/sessions/live" && !strings.Contains(response.Body, `"chat-owned"`) {
				t.Fatalf("shared live session hidden: %+v", response)
			}
		}
		for _, endpoint := range []string{"history?session=secret&before=secret", "activity", "tasks", "dag-runs", "goal", "media?toolCallId=secret&contentIndex=0", "files/read?path=canary.txt"} {
			response := q.get(actor, "/api/workspaces/ws-matrix/chats/"+chat.ID+"/"+endpoint)
			if response.Status != http.StatusNotFound {
				t.Fatalf("private endpoint = %+v", response)
			}
		}
		for _, path := range []string{"/api/fs/read?path=" + url.QueryEscape(privatePath), "/api/workspaces/ws-matrix/fs/read?path=" + url.QueryEscape(privatePath)} {
			response := q.get(actor, path)
			if response.Status < 400 || strings.Contains(response.Body, "private-canary") {
				t.Fatalf("filesystem bypass = %+v", response)
			}
		}
		socket := q.connect(actor)
		socket.send(map[string]any{"type": "sessions.subscribe", "mode": "all_live"})
		if frame := socket.frames.next(t, "ack"); frame["command"] != "sessions.subscribe" {
			t.Fatalf("sessions subscription = %v", frame)
		}
		owner.send(map[string]any{"type": "chat.send", "sessionId": chat.ID, "requestId": "live-" + actor, "run": map[string]any{"kind": "prompt", "message": "private live update"}})
		owner.frames.next(t, "run.done")
		socket.send(map[string]any{"type": "sessions.subscribe", "mode": "none"})
		socket.frames.next(t, "ack")
		socket.frames.mu.Lock()
		for _, frame := range socket.frames.frames {
			if frame["type"] == "sessions.activity" && frame["sessionId"] == chat.ID {
				t.Errorf("private fan-out: %v", frame)
			}
		}
		socket.frames.mu.Unlock()
		socket.send(map[string]any{"type": "chat.create", "wsId": "ws-matrix", "chatId": chat.ID})
		if frame := socket.frames.next(t, "error"); frame["code"] != "no_chat" {
			t.Fatalf("private attach = %v", frame)
		}
		socket.send(map[string]any{"type": "chat.send", "sessionId": chat.ID, "requestId": "foreign-prompt", "run": map[string]any{"kind": "prompt", "message": "forbidden"}})
		if frame := socket.frames.next(t, "error"); frame["code"] != "session_mismatch" {
			t.Fatalf("private send = %v", frame)
		}
		socket.send(map[string]any{"type": "sessions.subscribe", "mode": "explicit", "sessionIds": []string{chat.ID}})
		if frame := socket.frames.next(t, "error"); frame["code"] != "no_chat" {
			t.Fatalf("private subscription = %v", frame)
		}
		socket.send(map[string]any{"type": "chat.create", "wsId": "ws-matrix", "chatId": "chat-owned"})
		admissionCode := "shared_checkpoint_required"
		if actor == "admin" {
			admissionCode = "requires_multi_user"
		}
		if frame := socket.frames.next(t, "error"); frame["code"] != admissionCode {
			t.Fatalf("shared admission = %v", frame)
		}
	}
	if response := q.get("peer", "/api/workspaces/ws-matrix/fs/read?path=public.txt"); response.Status != 200 || !strings.Contains(response.Body, "public-canary") {
		t.Fatalf("ordinary project access = %+v", response)
	}
	if f.daemon.OpenCount() != 1 || f.daemon.RequestCount(omorpc.CmdPrompt) != 5 {
		t.Fatalf("foreign execution reached engine: opens=%d prompts=%d", f.daemon.OpenCount(), f.daemon.RequestCount(omorpc.CmdPrompt))
	}
	q.paths("after")
}

func (q *privateQAWire) paths(label string) {
	q.t.Helper()
	type entry struct {
		Path   string
		Mode   string
		SHA256 string
	}
	entries := make([]entry, 0)
	root := q.fixture.cursors.StateDir()
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		record := entry{Path: path, Mode: info.Mode().String()}
		if info.Mode().IsRegular() {
			data, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			hash := sha256.Sum256(data)
			record.SHA256 = hex.EncodeToString(hash[:])
		}
		entries = append(entries, record)
		return nil
	})
	if err != nil {
		q.t.Fatal(err)
	}
	raw, err := json.MarshalIndent(entries, "", "  ")
	if err != nil {
		q.t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(q.evidence, "private-chat-paths-"+label+".json"), raw, 0o600); err != nil {
		q.t.Fatal(err)
	}
}
