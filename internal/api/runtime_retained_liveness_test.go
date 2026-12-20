//go:build linux

package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestRuntimeCleanup_retained_inventory_exposesUnknownLiveness(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	chat, err := f.cursors.GetChat("chat-owned")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = cursorstore.ChatModeIsolated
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
	if err := json.Unmarshal(listed.Body.Bytes(), &inventory); err != nil {
		t.Fatal(err)
	}
	if len(inventory.Items) != 1 || inventory.Items[0].LivenessKnown == nil {
		t.Fatalf("inventory omitted liveness certainty: %+v", inventory.Items)
	}
	if *inventory.Items[0].LivenessKnown || !inventory.Items[0].Active {
		t.Fatalf("unknown session liveness = %+v, want active with unknown certainty", inventory.Items[0])
	}
	if inventory.Items[0].Reason != "session liveness could not be verified" {
		t.Fatalf("unknown session liveness reason = %q", inventory.Items[0].Reason)
	}

	cleanup := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodPost,
		"/api/runtime/retained/chat-owned/cleanup",
		strings.NewReader(`{"revision":"`+inventory.Items[0].Revision+`","discard":true}`),
	))
	if cleanup.Code != http.StatusConflict {
		t.Fatalf("unknown-liveness cleanup status=%d body=%s", cleanup.Code, cleanup.Body.String())
	}
	if _, err := os.Stat(record.Profile.ArtifactRoot); err != nil {
		t.Fatalf("unknown-liveness cleanup removed protected generation: %v", err)
	}
}
