package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

func TestSharedChat_selection_refuses_execution_without_checkpoint(t *testing.T) {
	// Given
	f := newAuthzFixture(t)
	f.server.cfg.OIDCIssuer = "https://fixture.invalid"
	// When
	response := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(http.MethodPost, "/api/workspaces/ws-matrix/chats", strings.NewReader(`{"mode":"shared"}`)))
	// Then
	var body struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusConflict || body.Code != "requires_multi_user" {
		t.Fatalf("selection = %d %s", response.Code, response.Body.String())
	}
}

func TestPrivateChat_creation_defaults_to_isolated_creator(t *testing.T) {
	// Given
	f := newAuthzFixture(t)
	f.server.cfg.OIDCIssuer = "https://fixture.invalid"
	// When
	response := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(http.MethodPost, "/api/workspaces/ws-matrix/chats", strings.NewReader(`{"name":"new"}`)))
	// Then
	var body struct {
		ID        string `json:"id"`
		Mode      string `json:"mode"`
		CreatedBy string `json:"createdBy"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusCreated || body.Mode != "isolated" || body.CreatedBy != "editor" {
		t.Fatalf("creation = %d %s", response.Code, response.Body.String())
	}
	stored, err := f.cursors.GetChat(body.ID)
	if err != nil {
		t.Fatal(err)
	}
	if stored.Mode != "isolated" || stored.CreatedBy != "editor" {
		t.Fatalf("stored = %+v", stored)
	}
}

func TestFrameAuthorization_private_chat_hides_from_project_owner(t *testing.T) {
	// Given
	f := newWSAuthzFixture(t)
	f.server.cfg.MultiUser = true
	chat, err := f.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.Mode = "isolated"
	if err := f.cursors.UpdateChat(chat); err != nil {
		t.Fatal(err)
	}
	conn, frames := f.connect(t, "owner")
	// When
	got := f.create(t, conn, frames, chat.ID)
	// Then
	if got != "no_chat" {
		t.Fatalf("private attach = %s", got)
	}
	if opens := f.daemon.OpenCount(); opens != 0 {
		t.Fatalf("engine opens = %d", opens)
	}
}

func TestSharedChat_admission_refuses_owner_execution(t *testing.T) {
	// Given
	f := newWSAuthzFixture(t)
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
	if _, err := f.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	conn, frames := f.connect(t, "editor")
	// When
	got := f.create(t, conn, frames, "chat-owned")
	// Then
	if got != "shared_checkpoint_required" {
		t.Fatalf("shared admission = %s", got)
	}
	if opens := f.daemon.OpenCount(); opens != 0 {
		t.Fatalf("engine opens = %d", opens)
	}
}
