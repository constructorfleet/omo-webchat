package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

func TestPrivateChat_normalizes_creator_only_when_single_user(t *testing.T) {
	for _, tc := range []struct{ name, issuer, creator string }{
		{"single user", "", "local"},
		{"sso identity", "https://fixture.invalid", "editor"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// Given
			f := newAuthzFixture(t)
			f.server.cfg.OIDCIssuer = tc.issuer
			// When
			response := serveAs(f.server.Handler(), f.tokens["editor"], httptest.NewRequest(http.MethodPost, "/api/workspaces/ws-matrix/chats", strings.NewReader(`{}`)))
			// Then
			var result struct {
				CreatedBy string `json:"createdBy"`
				Mode      string `json:"mode"`
			}
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if response.Code != http.StatusCreated || result.CreatedBy != tc.creator || result.Mode != "isolated" {
				t.Fatalf("creation = %d %s", response.Code, response.Body.String())
			}
		})
	}
}

func TestSharedChat_single_local_sso_identity_still_requires_checkpoint(t *testing.T) {
	// Given: sso-dev with exactly one effective local participant.
	f := newAuthzFixture(t)
	f.server.cfg.OIDCIssuer = "https://fixture.invalid"
	for _, userID := range matrixUsers {
		if err := f.identities.PutUser(identity.User{ID: userID, Disabled: true}); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.identities.PutUser(identity.User{ID: "local", Admin: true}); err != nil {
		t.Fatal(err)
	}
	token, err := f.server.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}
	// When
	response := serveAs(f.server.Handler(), token, httptest.NewRequest(http.MethodPost, "/api/workspaces/ws-matrix/chats", strings.NewReader(`{"mode":"shared"}`)))
	// Then
	var result struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusConflict || result.Code != "shared_checkpoint_required" {
		t.Fatalf("selection = %d %s", response.Code, response.Body.String())
	}
}
