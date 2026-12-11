package api

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
	awstoolauth "github.com/DevNewbie1826/omo-webchat/internal/toolauth/adapters/aws"
	gcloudtoolauth "github.com/DevNewbie1826/omo-webchat/internal/toolauth/adapters/gcloud"
	giteatoolauth "github.com/DevNewbie1826/omo-webchat/internal/toolauth/adapters/gitea"
	githubtoolauth "github.com/DevNewbie1826/omo-webchat/internal/toolauth/adapters/github"
	glabtoolauth "github.com/DevNewbie1826/omo-webchat/internal/toolauth/adapters/glab"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
)

type toolAuthCall struct {
	op, userID, credential, host, keyName, user string
	tool                                        accounts.ToolAuthID
}

type toolAuthControllerStub struct {
	calls      chan toolAuthCall
	configured bool
	err        error
	gitea      []accounts.GiteaAuthAccount
}

func (s *toolAuthControllerStub) AWSAuthStatus(
	context.Context,
	string,
) (accounts.AWSAuth, error) {
	return accounts.AWSAuth{}, s.err
}

func (s *toolAuthControllerStub) SetAWSAPIAuth(
	context.Context,
	string,
	accounts.AWSAPIAuthInput,
) error {
	return s.err
}

func (s *toolAuthControllerStub) SetAWSRolesAnywhereAuth(
	context.Context,
	string,
	accounts.AWSRolesAnywhereInput,
) error {
	return s.err
}

func (s *toolAuthControllerStub) SetAWSSSOAuth(
	context.Context,
	string,
	awssso.State,
) error {
	return s.err
}

func (s *toolAuthControllerStub) DeleteAWSAuth(context.Context, string) error {
	return s.err
}

func (s *toolAuthControllerStub) GCloudAuthStatus(
	context.Context,
	string,
) (accounts.GCloudAuth, error) {
	return accounts.GCloudAuth{}, s.err
}

func (s *toolAuthControllerStub) SetGCloudServiceAccountAuth(
	context.Context,
	string,
	accounts.GCloudServiceAccountInput,
) error {
	return s.err
}

func (s *toolAuthControllerStub) BeginGCloudLogin(
	context.Context,
	string,
	accounts.GCloudLoginInput,
) (accounts.GCloudLoginSession, error) {
	return accounts.GCloudLoginSession{
		SessionID: "0123456789abcdef0123456789abcdef",
		URL:       "https://accounts.google.com/o/oauth2/auth?state=test",
	}, s.err
}

func (s *toolAuthControllerStub) ResumeGCloudLogin(
	context.Context,
	string,
	accounts.GCloudLoginResumeInput,
) (accounts.GCloudAuth, error) {
	return accounts.GCloudAuth{
		Method: "oauth", Identity: "alice@example.com",
		Project: "target-project", Configured: true,
	}, s.err
}

func (s *toolAuthControllerStub) CancelGCloudLogin(context.Context, string, string) error {
	return s.err
}

func (s *toolAuthControllerStub) DeleteGCloudAuth(context.Context, string) error {
	return s.err
}

func (s *toolAuthControllerStub) ListGiteaAuth(_ context.Context, userID string) ([]accounts.GiteaAuthAccount, error) {
	s.calls <- toolAuthCall{op: "gitea-list", userID: userID}
	return s.gitea, s.err
}

func (s *toolAuthControllerStub) SetGiteaSSHAuth(
	_ context.Context, userID string, host string, keyName string,
) ([]accounts.GiteaAuthAccount, error) {
	s.calls <- toolAuthCall{op: "gitea-set", userID: userID, host: host, keyName: keyName}
	s.gitea = []accounts.GiteaAuthAccount{{
		Host: host, User: "alice", Active: true, Method: "httpsign", Available: true,
	}}
	return s.gitea, s.err
}

func (s *toolAuthControllerStub) DeleteGiteaAuth(
	_ context.Context, userID string, host string, user string,
) ([]accounts.GiteaAuthAccount, error) {
	s.calls <- toolAuthCall{op: "gitea-delete", userID: userID, host: host, user: user}
	s.gitea = []accounts.GiteaAuthAccount{}
	return s.gitea, s.err
}

func (s *toolAuthControllerStub) GlabAuthStatus(_ context.Context, userID string) (accounts.GlabAuth, error) {
	s.calls <- toolAuthCall{op: "glab-status", userID: userID}
	return accounts.GlabAuth{}, s.err
}

func (s *toolAuthControllerStub) SetGlabAuth(_ context.Context, userID string, host string, token string) error {
	s.calls <- toolAuthCall{op: "glab-set", userID: userID, host: host, credential: token}
	return s.err
}

func (s *toolAuthControllerStub) SetGlabDeviceAuth(
	_ context.Context,
	userID string,
	host string,
	token string,
) error {
	s.calls <- toolAuthCall{op: "glab-device-set", userID: userID, host: host, credential: token}
	return s.err
}

func (s *toolAuthControllerStub) DeleteGlabAuth(_ context.Context, userID string) error {
	s.calls <- toolAuthCall{op: "glab-delete", userID: userID}
	return s.err
}

func (s *toolAuthControllerStub) ToolAuthStatus(
	_ context.Context,
	userID string,
	tool accounts.ToolAuthID,
) (accounts.ToolAuth, error) {
	s.calls <- toolAuthCall{op: "status", userID: userID, tool: tool}
	return accounts.ToolAuth{Tool: tool, Configured: s.configured}, s.err
}

func (s *toolAuthControllerStub) SetToolAuth(
	_ context.Context,
	userID string,
	tool accounts.ToolAuthID,
	credential string,
) error {
	s.calls <- toolAuthCall{op: "set", userID: userID, tool: tool, credential: credential}
	s.configured = true
	return s.err
}

func (s *toolAuthControllerStub) DeleteToolAuth(
	_ context.Context,
	userID string,
	tool accounts.ToolAuthID,
) error {
	s.calls <- toolAuthCall{op: "delete", userID: userID, tool: tool}
	s.configured = false
	return s.err
}

func (s *toolAuthControllerStub) BeginGitHubLogin(
	context.Context, string,
) (accounts.GitHubLoginSession, error) {
	return accounts.GitHubLoginSession{
		SessionID: "0123456789abcdef0123456789abcdef",
		URL:       "https://github.com/login/device?user_code=ABCD-1234",
		UserCode:  "ABCD-1234",
	}, s.err
}

func (s *toolAuthControllerStub) PollGitHubLogin(
	context.Context, string, string,
) (accounts.GitHubLoginState, error) {
	return accounts.GitHubLoginState{}, s.err
}

func (s *toolAuthControllerStub) CancelGitHubLogin(context.Context, string, string) error {
	return s.err
}

func newToolAuthRouteServer(t *testing.T, cfg *config.Config, stub ToolAuthController) authzFixture {
	t.Helper()
	fixture := newAuthzFixture(t)
	registry, err := toolauth.NewRegistry(
		awstoolauth.New(t.Context(), stub, true), githubtoolauth.New(t.Context(), stub),
		gcloudtoolauth.New(stub, true), giteatoolauth.New(stub),
		glabtoolauth.New(t.Context(), stub),
	)
	if err != nil {
		t.Fatal(err)
	}
	catalog, err := toolauth.NewService(registry, nil)
	if err != nil {
		t.Fatal(err)
	}
	fixture.server = New(t.Context(), cfg, nil, fixture.server.sessions, nil, http.NotFoundHandler(),
		slog.New(slog.NewTextHandler(io.Discard, nil)), WithIdentity(fixture.identities, nil),
		WithToolAuth(stub), WithToolAuthCatalog(catalog))
	return fixture
}

func TestToolAuthRoutesManageOnlyTheSignedInUsersCredential(t *testing.T) {
	stub := &toolAuthControllerStub{calls: make(chan toolAuthCall, 8)}
	fixture := newToolAuthRouteServer(t, &config.Config{MultiUser: true}, stub)
	const userID = "editor"
	const secret = "github_pat_private_marker_0123456789"

	get := serveAs(fixture.server.Handler(), fixture.tokens[userID],
		httptest.NewRequest(http.MethodGet, "/api/me/tool-auth/github", nil))
	if get.Code != http.StatusOK || strings.Contains(get.Body.String(), secret) ||
		!strings.Contains(get.Body.String(), `"configured":false`) {
		t.Fatalf("initial GET = %d %s", get.Code, get.Body.String())
	}
	if call := <-stub.calls; call != (toolAuthCall{op: "status", userID: userID, tool: accounts.ToolAuthGitHub}) {
		t.Fatalf("initial status call = %+v", call)
	}

	put := serveAs(fixture.server.Handler(), fixture.tokens[userID], httptest.NewRequest(
		http.MethodPut,
		"/api/me/tool-auth/github",
		strings.NewReader(`{"credential":"`+secret+`"}`),
	))
	if put.Code != http.StatusOK || strings.Contains(put.Body.String(), secret) ||
		!strings.Contains(put.Body.String(), `"configured":true`) {
		t.Fatalf("PUT = %d %s", put.Code, put.Body.String())
	}
	if call := <-stub.calls; call != (toolAuthCall{
		op: "set", userID: userID, tool: accounts.ToolAuthGitHub, credential: secret,
	}) {
		t.Fatalf("set call = %+v", call)
	}
	if call := <-stub.calls; call != (toolAuthCall{op: "status", userID: userID, tool: accounts.ToolAuthGitHub}) {
		t.Fatalf("configured status call = %+v", call)
	}

	deleted := serveAs(fixture.server.Handler(), fixture.tokens[userID],
		httptest.NewRequest(http.MethodDelete, "/api/me/tool-auth/github", nil))
	if deleted.Code != http.StatusNoContent || deleted.Body.Len() != 0 {
		t.Fatalf("DELETE = %d %s", deleted.Code, deleted.Body.String())
	}
	if call := <-stub.calls; call != (toolAuthCall{op: "delete", userID: userID, tool: accounts.ToolAuthGitHub}) {
		t.Fatalf("delete call = %+v", call)
	}
}

func TestToolAuthCatalogListsRegisteredAdaptersAndCurrentState(t *testing.T) {
	stub := &toolAuthControllerStub{
		calls: make(chan toolAuthCall, 8), configured: true,
		gitea: []accounts.GiteaAuthAccount{{
			Host: "https://gitea.example.com", User: "alice", Active: true,
			Method: "httpsign", Available: true,
		}},
	}
	fixture := newToolAuthRouteServer(t, &config.Config{MultiUser: true}, stub)
	idRange, err := identity.NewUIDRange(20_000, 20_010)
	if err != nil {
		t.Fatal(err)
	}
	account, err := fixture.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "editor", Username: "editor", Home: filepath.Join(t.TempDir(), "editor"),
	}, idRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	response := serveAs(fixture.server.Handler(), fixture.tokens["editor"],
		httptest.NewRequest(http.MethodGet, "/api/me/tool-auth", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("catalog = %d %s", response.Code, response.Body.String())
	}
	body := response.Body.String()
	for _, marker := range []string{
		`"id":"github"`, `"id":"gitea"`, `"id":"glab"`, `"interaction":"one-shot"`,
		`"key":"default"`, `"host":"https://gitea.example.com"`,
	} {
		if !strings.Contains(body, marker) {
			t.Errorf("catalog missing %q: %s", marker, body)
		}
	}
}

func TestToolAuthRoutesRejectInvalidRequestsAndMapControllerErrors(t *testing.T) {
	stub := &toolAuthControllerStub{calls: make(chan toolAuthCall, 8)}
	fixture := newToolAuthRouteServer(t, &config.Config{MultiUser: true}, stub)

	for name, body := range map[string]string{
		"missing credential": `{}`,
		"unknown field":      `{"credential":"token","extra":true}`,
		"trailing value":     `{"credential":"token"} {}`,
	} {
		response := serveAs(fixture.server.Handler(), fixture.tokens["editor"], httptest.NewRequest(
			http.MethodPut, "/api/me/tool-auth/github", strings.NewReader(body),
		))
		if response.Code != http.StatusBadRequest {
			t.Errorf("%s = %d %s, want 400", name, response.Code, response.Body.String())
		}
	}
	if len(stub.calls) != 0 {
		t.Fatalf("invalid requests reached controller: %d calls", len(stub.calls))
	}

	for err, want := range map[error]int{
		accounts.ErrToolAuthUnsupported: http.StatusNotFound,
		accounts.ErrToolAuthInvalid:     http.StatusBadRequest,
		accounts.ErrProvisioning:        http.StatusConflict,
		errors.New("failed"):            http.StatusInternalServerError,
	} {
		failing := &toolAuthControllerStub{calls: make(chan toolAuthCall, 2), err: err}
		server := newToolAuthRouteServer(t, &config.Config{MultiUser: true}, failing)
		response := serveAs(server.server.Handler(), server.tokens["editor"],
			httptest.NewRequest(http.MethodGet, "/api/me/tool-auth/github", nil))
		if response.Code != want {
			t.Errorf("%v = %d %s, want %d", err, response.Code, response.Body.String(), want)
		}
	}

	single := newToolAuthRouteServer(t, &config.Config{}, stub)
	response := serveAs(single.server.Handler(), single.tokens["editor"],
		httptest.NewRequest(http.MethodGet, "/api/me/tool-auth/github", nil))
	if response.Code != http.StatusConflict {
		t.Fatalf("single-user GET = %d, want 409", response.Code)
	}
}

func TestGiteaToolAuthRoutesConfigureListAndDeleteSSHLogin(t *testing.T) {
	stub := &toolAuthControllerStub{calls: make(chan toolAuthCall, 8)}
	fixture := newToolAuthRouteServer(t, &config.Config{MultiUser: true}, stub)
	const userID = "editor"
	const host = "https://gitea.example.com"

	put := serveAs(fixture.server.Handler(), fixture.tokens[userID], httptest.NewRequest(
		http.MethodPut, "/api/me/tool-auth/gitea",
		strings.NewReader(`{"host":"`+host+`","keyName":"id_ed25519"}`),
	))
	if put.Code != http.StatusOK || !strings.Contains(put.Body.String(), `"user":"alice"`) {
		t.Fatalf("Gitea PUT = %d %s", put.Code, put.Body.String())
	}
	if call := <-stub.calls; call != (toolAuthCall{
		op: "gitea-set", userID: userID, host: host, keyName: "id_ed25519",
	}) {
		t.Fatalf("Gitea set call = %+v", call)
	}

	get := serveAs(fixture.server.Handler(), fixture.tokens[userID],
		httptest.NewRequest(http.MethodGet, "/api/me/tool-auth/gitea", nil))
	if get.Code != http.StatusOK || !strings.Contains(get.Body.String(), `"method":"httpsign"`) {
		t.Fatalf("Gitea GET = %d %s", get.Code, get.Body.String())
	}
	if call := <-stub.calls; call != (toolAuthCall{op: "gitea-list", userID: userID}) {
		t.Fatalf("Gitea list call = %+v", call)
	}

	deleted := serveAs(fixture.server.Handler(), fixture.tokens[userID], httptest.NewRequest(
		http.MethodDelete, "/api/me/tool-auth/gitea",
		strings.NewReader(`{"host":"`+host+`","user":"alice"}`),
	))
	if deleted.Code != http.StatusOK || !strings.Contains(deleted.Body.String(), `"accounts":[]`) {
		t.Fatalf("Gitea DELETE = %d %s", deleted.Code, deleted.Body.String())
	}
	if call := <-stub.calls; call != (toolAuthCall{
		op: "gitea-delete", userID: userID, host: host, user: "alice",
	}) {
		t.Fatalf("Gitea delete call = %+v", call)
	}
}
