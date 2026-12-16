package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

func TestSharedCheckpointCapabilityRequiresBothEngineCapabilities(t *testing.T) {
	for _, tc := range []struct {
		name         string
		capabilities []string
		want         bool
	}{
		{name: "missing", want: false},
		{name: "checkpoint only", capabilities: []string{"shared_checkpoint_v1"}, want: false},
		{name: "runtime only", capabilities: []string{"workspace_runtime_v1"}, want: false},
		{name: "both", capabilities: []string{"shared_checkpoint_v1", "workspace_runtime_v1"}, want: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := supportsSharedCheckpoint(tc.capabilities); got != tc.want {
				t.Fatalf("shared checkpoint support = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestSharedChatCreate_whenCheckpointReady_persistsFirstActorController(t *testing.T) {
	f := newAuthzFixture(t)
	f.server.cfg.MultiUser = true
	rangeIDs, err := identity.NewUIDRange(12000, 12010)
	if err != nil {
		t.Fatal(err)
	}
	account, err := f.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "editor", Username: "editor", Home: filepath.Join(t.TempDir(), "editor-home"),
	}, rangeIDs)
	if err != nil {
		t.Fatal(err)
	}
	account, err = f.identities.MarkAccountProvisioned(account)
	if err != nil {
		t.Fatal(err)
	}
	if err := f.identities.PutProjectSettings(identity.ProjectSettings{
		ProjectID: "ws-matrix", Provisioning: identity.ProjectProvisioningReady,
	}); err != nil {
		t.Fatal(err)
	}
	f.server.sharedExecution, err = session.OpenSharedStore(filepath.Join(t.TempDir(), "shared.json"))
	if err != nil {
		t.Fatal(err)
	}
	f.server.sharedCheckpoint = true

	request := httptest.NewRequest(http.MethodPost, "/api/workspaces/ws-matrix/chats", strings.NewReader(`{"mode":"shared"}`))
	response := serveAs(f.server.Handler(), f.tokens["editor"], request)
	if response.Code != http.StatusCreated {
		t.Fatalf("shared create = %d %s, want 201", response.Code, response.Body.String())
	}
	var result struct {
		ID   string `json:"id"`
		Mode string `json:"mode"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	chat, err := f.cursors.GetChat(result.ID)
	if err != nil {
		t.Fatal(err)
	}
	if result.Mode != "shared" || chat.Mode != cursorstore.ChatModeShared {
		t.Fatalf("shared create result=%+v chat=%+v", result, chat)
	}
	expectedActor, err := f.server.sharedActor("editor")
	if err != nil {
		t.Fatal(err)
	}
	controller, ok := f.server.sharedExecution.Controller(chat.ID)
	if !ok || controller.Actor != expectedActor {
		t.Fatalf("first controller = %+v (ok=%v), want provisioned editor account incarnation", controller, ok)
	}
}

func TestFrameAuthorization_execution_restrictions_when_mode_requires_capability(t *testing.T) {
	for _, tc := range []struct {
		name        string
		mode        cursorstore.ChatMode
		multi       bool
		engineOwner string
		want        string
	}{
		{"sso private", cursorstore.ChatModeIsolated, false, "", "requires_multi_user"},
		{"sso shared", cursorstore.ChatModeShared, false, "", "requires_multi_user"},
		{"legacy unclassified", cursorstore.ChatModeUnclassified, true, "", "runtime_mode_required"},
		{"private shared engine", cursorstore.ChatModeIsolated, true, "local", "engine_owner_mismatch"},
		{"private foreign engine", cursorstore.ChatModeIsolated, true, "owner", "engine_owner_mismatch"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// Given
			f := newWSAuthzFixture(t)
			f.server.cfg.MultiUser = tc.multi
			f.server.cfg.OIDCIssuer = "https://fixture.invalid"
			chat, err := f.cursors.GetChat("chat-editor")
			if err != nil {
				t.Fatal(err)
			}
			chat.Mode, chat.EngineOwner = tc.mode, tc.engineOwner
			if err := f.cursors.UpdateChat(chat); err != nil {
				t.Fatal(err)
			}
			conn, frames := f.connect(t, "editor")
			// When
			got := f.create(t, conn, frames, chat.ID)
			// Then
			if got != tc.want || f.daemon.OpenCount() != 0 {
				t.Fatalf("admission = %s, opens = %d", got, f.daemon.OpenCount())
			}
		})
	}
}

func TestPrivateChat_owner_requires_current_project_access(t *testing.T) {
	// Given
	f := newWSAuthzFixture(t)
	f.server.cfg.MultiUser = true
	chat, err := f.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = cursorstore.ChatModeIsolated
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	conn, frames := f.connect(t, "editor")
	if got := f.create(t, conn, frames, chat.ID); got != "ready" {
		t.Fatalf("owner attach = %s", got)
	}
	// When
	if err := f.identities.DeleteGrant("ws-matrix", "user:editor"); err != nil {
		t.Fatal(err)
	}
	// Then
	frames.nextMatching(t, "error", func(frame map[string]any) bool { return frame["code"] == "access_revoked" })
}
