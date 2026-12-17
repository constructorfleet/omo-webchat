package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	runtime "github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

// TestStorageUsageQA uses the real router/auth middleware and real roots.
// The existing engine wire fixture proves session admission, not model output
// or dropped-UID isolation (which is covered by the independently accepted QA).
func TestStorageUsageQA(t *testing.T) {
	address := ""
	if raw := os.Getenv("WORKSPACE_RUNTIME_QA_BASE_URL"); raw != "" {
		base, err := url.Parse(raw)
		if err != nil || base.Scheme != "http" || base.Hostname() != "127.0.0.1" {
			t.Fatal("loopback HTTP required")
		}
		address = base.Host
	}
	f := newWSAuthzFixtureAt(t, address)
	f.server.cfg.MultiUser = true
	evidence := os.Getenv("WORKSPACE_RUNTIME_QA_EVIDENCE")
	if evidence == "" {
		evidence = t.TempDir()
	}
	wire := &privateQAWire{t: t, fixture: f, evidence: evidence}
	t.Cleanup(wire.save)
	workspace := filepath.Join(t.TempDir(), "workspace")
	if err := os.MkdirAll(workspace, 0700); err != nil {
		t.Fatal(err)
	}
	ws, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	ws.Path = workspace
	if err := f.cursors.SaveWorkspace(ws); err != nil {
		t.Fatal(err)
	}
	for _, actor := range []string{"owner", "editor"} {
		home := filepath.Join(t.TempDir(), actor)
		provisionAgentHome(t, f.identities, actor, home)
		storagePut(t, filepath.Join(home, "private-name-"+actor), "12345678901")
		account, _ := f.identities.Account(actor)
		storagePut(t, filepath.Join(workspace, ".omo/webchat-runtime/v1", fmt.Sprintf("%s-%d", account.Username, account.UID), "secret-chat/artifact"), "1234567")
	}
	storagePut(t, filepath.Join(workspace, "public"), "12345")
	outside := filepath.Join(t.TempDir(), "outside")
	storagePut(t, filepath.Join(outside, "secret"), strings.Repeat("outside", 100))
	if err := os.Symlink(outside, filepath.Join(workspace, "escape")); err != nil {
		t.Fatal(err)
	}
	if err := os.Link(filepath.Join(workspace, "public"), filepath.Join(workspace, "duplicate")); err != nil {
		t.Fatal(err)
	}

	t.Run("attribution-and-capacity", func(t *testing.T) {
		// When
		response := wire.get("owner", "/api/workspaces/ws-matrix/storage")
		// Then
		if response.Status != 200 {
			t.Fatalf("response=%+v", response)
		}
		var usage runtime.StorageUsage
		if err := json.Unmarshal([]byte(response.Body), &usage); err != nil {
			t.Fatal(err)
		}
		if goruntime.GOOS != "linux" {
			if usage.Shared.State != "unavailable" || usage.Shared.LogicalBytes != nil ||
				usage.Runtime.State != "unavailable" || usage.Runtime.LogicalBytes != nil ||
				usage.Enforcement != "unbounded" || len(usage.Filesystems) != 1 ||
				usage.Filesystems[0].State != "unavailable" || usage.Filesystems[0].TotalBytes != nil || usage.MeasuredAt.IsZero() {
				t.Fatalf("unsupported platform usage=%s", response.Body)
			}
			return
		}
		if usage.Shared.LogicalBytes == nil || *usage.Shared.LogicalBytes != 5 || usage.Runtime.LogicalBytes == nil || *usage.Runtime.LogicalBytes != 14 || usage.SkippedSymlinks != 1 || usage.Enforcement != "unbounded" || usage.MeasuredAt.IsZero() {
			t.Fatalf("usage=%s", response.Body)
		}
		if len(usage.Filesystems) != 1 {
			t.Fatal(response.Body)
		}
		capacity := usage.Filesystems[0]
		switch capacity.State {
		case "measured":
			if capacity.TotalBytes == nil || *capacity.TotalBytes == 0 || capacity.AvailableBytes == nil || capacity.Utilization == nil || capacity.Warning != (*capacity.Utilization >= 0.9) {
				t.Fatalf("invalid measured capacity=%+v", capacity)
			}
		case "unavailable":
			if capacity.TotalBytes != nil || capacity.AvailableBytes != nil || capacity.Utilization != nil {
				t.Fatalf("invented capacity=%+v", capacity)
			}
		default:
			t.Fatalf("unknown capacity=%+v", capacity)
		}
	})
	t.Run("roles-and-private-details", func(t *testing.T) {
		for _, actor := range matrixUsers {
			response := wire.get(actor, "/api/workspaces/ws-matrix/storage")
			want := map[string]int{"admin": 200, "owner": 200, "editor": 403, "follower": 403, "outsider": 404}[actor]
			if response.Status != want {
				t.Fatalf("actor=%s response=%+v", actor, response)
			}
		}
		response := wire.get("editor", "/api/me/storage?userId=owner&path=/")
		if response.Status != 200 {
			t.Fatal(response)
		}
		var usage runtime.StorageUsage
		if err := json.Unmarshal([]byte(response.Body), &usage); err != nil {
			t.Fatal(err)
		}
		if response := wire.get("editor", "/api/workspaces/ws-other/storage"); response.Status != 404 {
			t.Fatal(response)
		}
		if goruntime.GOOS != "linux" {
			if usage.Home.State != "unavailable" || usage.Home.LogicalBytes != nil ||
				usage.Runtime.State != "unavailable" || usage.Runtime.LogicalBytes != nil || usage.Enforcement != "unbounded" {
				t.Fatalf("unsupported platform user usage=%s", response.Body)
			}
			for _, private := range []string{"private-name", "secret-chat", workspace, "omo-u-owner", outside} {
				if strings.Contains(response.Body, private) {
					t.Fatalf("private detail: %s", response.Body)
				}
			}
			return
		}
		if usage.Home.LogicalBytes == nil || *usage.Home.LogicalBytes != 11 || usage.Runtime.LogicalBytes == nil || *usage.Runtime.LogicalBytes != 7 {
			t.Fatal(response.Body)
		}
		for _, private := range []string{"private-name", "secret-chat", workspace, "omo-u-owner", outside} {
			if strings.Contains(response.Body, private) {
				t.Fatalf("private detail: %s", response.Body)
			}
		}
	})
	t.Run("current-role", func(t *testing.T) {
		// Given: the session remains valid but the persisted project role changes.
		if err := f.identities.PutGrant(identity.Grant{ProjectID: "ws-matrix", Principal: "user:owner", Role: identity.RoleFollower}); err != nil {
			t.Fatal(err)
		}
		// When/Then
		if response := wire.get("owner", "/api/workspaces/ws-matrix/storage"); response.Status != 403 {
			t.Fatal(response)
		}
	})
	t.Run("unavailable", func(t *testing.T) {
		other, err := f.cursors.GetWorkspace("ws-other")
		if err != nil {
			t.Fatal(err)
		}
		other.Path = filepath.Join(t.TempDir(), "missing-private-path")
		if err := f.cursors.SaveWorkspace(other); err != nil {
			t.Fatal(err)
		}
		response := wire.get("admin", "/api/workspaces/ws-other/storage")
		var usage runtime.StorageUsage
		if err := json.Unmarshal([]byte(response.Body), &usage); err != nil {
			t.Fatal(err)
		}
		if response.Status != 200 || usage.Shared.State != "unavailable" || usage.Shared.LogicalBytes != nil || usage.Runtime.LogicalBytes != nil || len(usage.Filesystems) != 1 || usage.Filesystems[0].TotalBytes != nil || strings.Contains(response.Body, "missing-private-path") {
			t.Fatal(response)
		}
	})
	t.Run("session-starts-without-quota", func(t *testing.T) {
		// Given: single-user production runtime provisioning, no quota configured.
		single := newWSAuthzFixture(t)
		if err := single.identities.PutUser(identity.User{ID: "local", Admin: true}); err != nil {
			t.Fatal(err)
		}
		token, err := single.server.sessions.Create(t.Context(), "local")
		if err != nil {
			t.Fatal(err)
		}
		single.tokens["local"] = token
		source := filepath.Join(t.TempDir(), "source")
		storagePut(t, filepath.Join(source, "input"), "ordinary source")
		ws, err := single.cursors.GetWorkspace("ws-matrix")
		if err != nil {
			t.Fatal(err)
		}
		ws.Path = source
		if err := single.cursors.SaveWorkspace(ws); err != nil {
			t.Fatal(err)
		}
		t.Setenv("OMO_CODING_AGENT_DIR", filepath.Join(t.TempDir(), "agent"))
		withWorkspaceRuntime()(single.server)
		base := "http" + strings.TrimSuffix(strings.TrimPrefix(single.url, "ws"), "/api/v2/ws")
		request, err := http.NewRequestWithContext(t.Context(), http.MethodPost, base+"/api/workspaces/ws-matrix/chats", strings.NewReader(`{}`))
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Set("Content-Type", "application/json")
		request.AddCookie(&http.Cookie{Name: auth.CookieName, Value: single.tokens["local"]})
		client := &http.Client{Timeout: 30 * time.Second}
		response, err := client.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		raw, err := io.ReadAll(response.Body)
		if err != nil {
			t.Fatal(err)
		}
		if goruntime.GOOS != "linux" {
			var result struct {
				Code string `json:"code"`
			}
			if err := json.Unmarshal(raw, &result); err != nil {
				t.Fatal(err)
			}
			if response.StatusCode != http.StatusConflict || result.Code != "workspace_runtime_unsupported" {
				t.Fatalf("unsupported runtime session create=%d %s", response.StatusCode, raw)
			}
			return
		}
		if response.StatusCode != 201 {
			t.Fatalf("create=%d %s", response.StatusCode, raw)
		}
		var chat chatResponse
		if err := json.Unmarshal(raw, &chat); err != nil {
			t.Fatal(err)
		}
		if _, err := single.server.runtimes.Lookup(chat.ID); err != nil {
			t.Fatal(err)
		}
		sessionWire := &privateQAWire{t: t, fixture: single, evidence: evidence}
		t.Cleanup(func() {
			sessionWire.mu.Lock()
			defer sessionWire.mu.Unlock()
			raw, err := json.MarshalIndent(sessionWire.ws, "", "  ")
			if err != nil {
				t.Error(err)
				return
			}
			if err := os.WriteFile(filepath.Join(evidence, "storage-session-websocket.json"), raw, 0600); err != nil {
				t.Error(err)
			}
		})
		socket := sessionWire.connect("local")
		// When: open and execute through the authenticated WebSocket surface.
		socket.send(map[string]any{"type": "chat.create", "wsId": "ws-matrix", "chatId": chat.ID})
		ready := socket.frames.nextMatching(t, "", func(frame map[string]any) bool { return frame["type"] == "ready" || frame["type"] == "error" })
		if ready["type"] != "ready" {
			t.Fatalf("session admission=%v", ready)
		}
		socket.send(map[string]any{"type": "chat.send", "sessionId": chat.ID, "requestId": "unbounded-start", "run": map[string]any{"kind": "prompt", "message": "ordinary session"}})
		socket.frames.next(t, "run.done")
		// Then
		if single.daemon.OpenCount() != 1 {
			t.Fatalf("session opens=%d", single.daemon.OpenCount())
		}
	})
}
