package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	goruntime "runtime"
	"strings"
	"testing"

	runtime "github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestStorageAuthorization_workspace_owner_and_current_user(t *testing.T) {
	// Given: real filesystem roots and real router/session middleware.
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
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
	handler := f.server.Handler()
	// When/Then: only owners/admins may get project-wide aggregate usage.
	for _, actor := range matrixUsers {
		t.Run(actor, func(t *testing.T) {
			response := serveAs(handler, f.tokens[actor], httptest.NewRequest("GET", "/api/workspaces/ws-matrix/storage", nil))
			want := map[string]int{"admin": 200, "owner": 200, "editor": 403, "follower": 403, "outsider": 404}[actor]
			if response.Code != want {
				t.Fatalf("status=%d want=%d body=%s", response.Code, want, response.Body.String())
			}
			if response.Code == 200 {
				var usage runtime.StorageUsage
				if err := json.Unmarshal(response.Body.Bytes(), &usage); err != nil {
					t.Fatal(err)
				}
				if goruntime.GOOS != "linux" {
					if usage.Shared.State != "unavailable" || usage.Shared.LogicalBytes != nil ||
						usage.Runtime.State != "unavailable" || usage.Runtime.LogicalBytes != nil || usage.Enforcement != "unbounded" {
						t.Fatalf("unsupported platform usage=%s", response.Body.String())
					}
					return
				}
				if usage.Shared.LogicalBytes == nil || *usage.Shared.LogicalBytes != 5 || usage.Runtime.LogicalBytes == nil || *usage.Runtime.LogicalBytes != 14 {
					t.Fatalf("aggregate=%s", response.Body.String())
				}
			}
		})
	}
	t.Run("current-user", func(t *testing.T) {
		response := serveAs(handler, f.tokens["editor"], httptest.NewRequest("GET", "/api/me/storage?userId=owner&path=/", nil))
		if response.Code != 200 {
			t.Fatalf("status=%d body=%s", response.Code, response.Body.String())
		}
		var usage runtime.StorageUsage
		if err := json.Unmarshal(response.Body.Bytes(), &usage); err != nil {
			t.Fatal(err)
		}
		if goruntime.GOOS != "linux" {
			if usage.Home.State != "unavailable" || usage.Home.LogicalBytes != nil ||
				usage.Runtime.State != "unavailable" || usage.Runtime.LogicalBytes != nil || usage.Enforcement != "unbounded" {
				t.Fatalf("unsupported platform user usage=%s", response.Body.String())
			}
			for _, private := range []string{"private-name", "secret-chat", workspace, "omo-u-owner"} {
				if strings.Contains(response.Body.String(), private) {
					t.Fatalf("private detail leaked: %s", response.Body.String())
				}
			}
			return
		}
		if usage.Home.LogicalBytes == nil || *usage.Home.LogicalBytes != 11 || usage.Runtime.LogicalBytes == nil || *usage.Runtime.LogicalBytes != 7 || usage.Enforcement != "unbounded" || usage.MeasuredAt.IsZero() {
			t.Fatalf("user usage=%s", response.Body.String())
		}
		for _, private := range []string{"private-name", "secret-chat", workspace, "omo-u-owner"} {
			if strings.Contains(response.Body.String(), private) {
				t.Fatalf("private detail leaked: %s", response.Body.String())
			}
		}
	})
	t.Run("unauthenticated", func(t *testing.T) {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/me/storage", nil))
		if response.Code != 401 {
			t.Fatalf("status=%d", response.Code)
		}
	})
}

func TestStorageUnavailable_does_not_attribute_server_home_to_sso_actor(t *testing.T) {
	// Given: SSO without a provisioned per-user OS home is not single-user mode.
	f := newAuthzFixture(t)
	f.server.cfg.OIDCIssuer = "https://issuer.invalid"
	// When
	response := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest("GET", "/api/me/storage", nil))
	// Then
	var usage runtime.StorageUsage
	if err := json.Unmarshal(response.Body.Bytes(), &usage); err != nil {
		t.Fatal(err)
	}
	if response.Code != 200 || usage.Home.State != "unavailable" || usage.Home.LogicalBytes != nil {
		t.Fatalf("server home exposed: %s", response.Body.String())
	}
}

func storagePut(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
}
