package api

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/defaults"
)

func TestAdminDefaultOmoConfigLifecycleAndAuthz(t *testing.T) {
	fixture := newSharedCredentialFixture(t)
	store, err := defaults.NewStore(fixture.stateDir)
	if err != nil {
		t.Fatal(err)
	}
	fixture.server.defaultOmoConfig = store
	handler := fixture.server.Handler()

	getInitial := adminRequest(handler, fixture.tokens["admin"], http.MethodGet, "/api/admin/default-omo-config", "")
	if getInitial.Code != http.StatusOK {
		t.Fatalf("initial GET = %d %s, want 200", getInitial.Code, getInitial.Body.String())
	}
	var initial defaults.Config
	if err := json.Unmarshal(getInitial.Body.Bytes(), &initial); err != nil {
		t.Fatal(err)
	}
	if initial.Exists || initial.Content != "" || initial.Revision != "" {
		t.Fatalf("initial = %+v", initial)
	}

	nonAdmin := adminRequest(handler, fixture.tokens["editor"], http.MethodPut, "/api/admin/default-omo-config",
		`{"content":"{\n  \"model_profile\": \"default\"\n}\n","revision":""}`)
	if nonAdmin.Code != http.StatusForbidden {
		t.Fatalf("non-admin PUT = %d, want 403", nonAdmin.Code)
	}

	bad := adminRequest(handler, fixture.tokens["admin"], http.MethodPut, "/api/admin/default-omo-config",
		`{"content":"{ invalid","revision":""}`)
	if bad.Code != http.StatusBadRequest {
		t.Fatalf("invalid PUT = %d %s, want 400", bad.Code, bad.Body.String())
	}

	template := "{\n  \"model_profile\": \"default\"\n}\n"
	saved := adminRequest(handler, fixture.tokens["admin"], http.MethodPut, "/api/admin/default-omo-config",
		`{"content":`+jsonQuote(template)+`,"revision":""}`)
	if saved.Code != http.StatusOK {
		t.Fatalf("PUT = %d %s, want 200", saved.Code, saved.Body.String())
	}
	var current defaults.Config
	if err := json.Unmarshal(saved.Body.Bytes(), &current); err != nil {
		t.Fatal(err)
	}
	if !current.Exists || current.Content != template || current.Revision == "" {
		t.Fatalf("saved = %+v", current)
	}

	conflict := adminRequest(handler, fixture.tokens["admin"], http.MethodPut, "/api/admin/default-omo-config",
		`{"content":"{}","revision":"stale"}`)
	if conflict.Code != http.StatusConflict {
		t.Fatalf("stale PUT = %d, want 409", conflict.Code)
	}

	deleted := adminRequest(handler, fixture.tokens["admin"], http.MethodDelete, "/api/admin/default-omo-config", "")
	if deleted.Code != http.StatusNoContent {
		t.Fatalf("DELETE = %d %s, want 204", deleted.Code, deleted.Body.String())
	}
}

func jsonQuote(s string) string {
	raw, _ := json.Marshal(s)
	return string(raw)
}
