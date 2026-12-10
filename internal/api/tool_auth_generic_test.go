package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

func TestGenericToolAuthRoutesSubmitInspectAndRemoveIdentity(t *testing.T) {
	stub := &toolAuthControllerStub{calls: make(chan toolAuthCall, 16)}
	fixture := newToolAuthRouteServer(t, &config.Config{MultiUser: true}, stub)
	provisionToolAuthUser(t, fixture, "editor")
	const secret = "github_pat_private_marker_0123456789"

	submitted := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(
			http.MethodPut, "/api/me/tool-auth/github/methods/token",
			strings.NewReader(`{"fields":{"token":"`+secret+`"}}`),
		))
	if submitted.Code != http.StatusOK ||
		strings.Contains(submitted.Body.String(), secret) ||
		!strings.Contains(submitted.Body.String(), `"key":"default"`) {
		t.Fatalf("generic submit = %d %s", submitted.Code, submitted.Body.String())
	}

	state := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(http.MethodGet, "/api/me/tool-auth/github/state", nil))
	if state.Code != http.StatusOK || !strings.Contains(state.Body.String(), `"tool":"github"`) {
		t.Fatalf("generic state = %d %s", state.Code, state.Body.String())
	}

	removed := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(
			http.MethodDelete, "/api/me/tool-auth/github/identities",
			strings.NewReader(`{"identity":"default"}`),
		))
	if removed.Code != http.StatusOK || !strings.Contains(removed.Body.String(), `"identities":[]`) {
		t.Fatalf("generic remove = %d %s", removed.Code, removed.Body.String())
	}
}

func TestGenericToolAuthFlowEnforcesOwnershipBusyValidationAndLifecycle(t *testing.T) {
	stub := &toolAuthControllerStub{calls: make(chan toolAuthCall, 16)}
	fixture := newToolAuthRouteServer(t, &config.Config{MultiUser: true}, stub)
	provisionToolAuthUser(t, fixture, "editor")
	provisionToolAuthUser(t, fixture, "owner")

	begin := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(
			http.MethodPost, "/api/me/tool-auth/gcloud/flows",
			strings.NewReader(`{"method":"oauth","fields":{"project":"target-project"}}`),
		))
	if begin.Code != http.StatusCreated {
		t.Fatalf("begin = %d %s", begin.Code, begin.Body.String())
	}
	var started struct {
		FlowID toolauth.FlowID `json:"flowId"`
		Step   toolauth.Step   `json:"step"`
	}
	if err := json.Unmarshal(begin.Body.Bytes(), &started); err != nil {
		t.Fatal(err)
	}
	if started.FlowID == "" || started.Step.Kind != toolauth.StepPrompt ||
		started.Step.URL != "https://accounts.google.com/o/oauth2/auth?state=test" {
		t.Fatalf("started flow = %+v", started)
	}

	crossUser := serveAs(fixture.server.Handler(), fixture.tokens["owner"],
		httptest.NewRequest(
			http.MethodGet,
			"/api/me/tool-auth/gcloud/flows/"+string(started.FlowID), nil,
		))
	if crossUser.Code != http.StatusNotFound {
		t.Fatalf("cross-user flow = %d %s", crossUser.Code, crossUser.Body.String())
	}

	busy := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(
			http.MethodPost, "/api/me/tool-auth/gcloud/flows",
			strings.NewReader(`{"method":"oauth","fields":{"project":"target-project"}}`),
		))
	if busy.Code != http.StatusConflict {
		t.Fatalf("busy flow = %d %s", busy.Code, busy.Body.String())
	}

	invalid := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(
			http.MethodPost,
			"/api/me/tool-auth/gcloud/flows/"+string(started.FlowID),
			strings.NewReader(`{"fields":{"code":"contains space"}}`),
		))
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid resume = %d %s", invalid.Code, invalid.Body.String())
	}

	resumed := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(
			http.MethodPost,
			"/api/me/tool-auth/gcloud/flows/"+string(started.FlowID),
			strings.NewReader(`{"fields":{"code":"4/0AX4XfWh-code"}}`),
		))
	if resumed.Code != http.StatusOK ||
		!strings.Contains(resumed.Body.String(), `"kind":"done"`) {
		t.Fatalf("resume = %d %s", resumed.Code, resumed.Body.String())
	}

	next := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(
			http.MethodPost, "/api/me/tool-auth/gcloud/flows",
			strings.NewReader(`{"method":"oauth","fields":{"project":"target-project"}}`),
		))
	if next.Code != http.StatusCreated {
		t.Fatalf("next flow = %d %s", next.Code, next.Body.String())
	}
	if err := json.Unmarshal(next.Body.Bytes(), &started); err != nil {
		t.Fatal(err)
	}
	cancelled := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(
			http.MethodDelete,
			"/api/me/tool-auth/gcloud/flows/"+string(started.FlowID), nil,
		))
	if cancelled.Code != http.StatusNoContent {
		t.Fatalf("cancel = %d %s", cancelled.Code, cancelled.Body.String())
	}
}

func TestGenericToolAuthRoutesRejectUnknownAndTrailingFields(t *testing.T) {
	stub := &toolAuthControllerStub{calls: make(chan toolAuthCall, 4)}
	fixture := newToolAuthRouteServer(t, &config.Config{MultiUser: true}, stub)
	provisionToolAuthUser(t, fixture, "editor")
	for _, body := range []string{
		`{"fields":{"token":"abc"},"extra":true}`,
		`{"fields":{"token":"abc"}} {}`,
	} {
		response := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
			httptest.NewRequest(
				http.MethodPut, "/api/me/tool-auth/github/methods/token",
				strings.NewReader(body),
			))
		if response.Code != http.StatusBadRequest {
			t.Errorf("body %q = %d %s", body, response.Code, response.Body.String())
		}
	}
	unknown := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(http.MethodGet, "/api/me/tool-auth/unknown/state", nil))
	if unknown.Code != http.StatusNotFound {
		t.Fatalf("unknown tool = %d %s", unknown.Code, unknown.Body.String())
	}
}

func provisionToolAuthUser(t *testing.T, fixture authzFixture, userID string) {
	t.Helper()
	idRange, err := identity.NewUIDRange(20_000, 20_100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := fixture.identities.ReserveAccount(identity.AccountAllocation{
		UserID: userID, Username: userID, Home: filepath.Join(t.TempDir(), userID),
	}, idRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
}
