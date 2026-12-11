package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
)

type ToolAuthController interface {
	AWSAuthStatus(context.Context, string) (accounts.AWSAuth, error)
	SetAWSAPIAuth(context.Context, string, accounts.AWSAPIAuthInput) error
	SetAWSRolesAnywhereAuth(context.Context, string, accounts.AWSRolesAnywhereInput) error
	SetAWSSSOAuth(context.Context, string, awssso.State) error
	DeleteAWSAuth(context.Context, string) error
	GCloudAuthStatus(context.Context, string) (accounts.GCloudAuth, error)
	SetGCloudServiceAccountAuth(context.Context, string, accounts.GCloudServiceAccountInput) error
	BeginGCloudLogin(context.Context, string, accounts.GCloudLoginInput) (accounts.GCloudLoginSession, error)
	ResumeGCloudLogin(context.Context, string, accounts.GCloudLoginResumeInput) (accounts.GCloudAuth, error)
	CancelGCloudLogin(context.Context, string, string) error
	DeleteGCloudAuth(context.Context, string) error
	ToolAuthStatus(context.Context, string, accounts.ToolAuthID) (accounts.ToolAuth, error)
	SetToolAuth(context.Context, string, accounts.ToolAuthID, string) error
	DeleteToolAuth(context.Context, string, accounts.ToolAuthID) error
	BeginGitHubLogin(context.Context, string) (accounts.GitHubLoginSession, error)
	PollGitHubLogin(context.Context, string, string) (accounts.GitHubLoginState, error)
	CancelGitHubLogin(context.Context, string, string) error
	ListGiteaAuth(context.Context, string) ([]accounts.GiteaAuthAccount, error)
	SetGiteaSSHAuth(context.Context, string, string, string) ([]accounts.GiteaAuthAccount, error)
	DeleteGiteaAuth(context.Context, string, string, string) ([]accounts.GiteaAuthAccount, error)
	GlabAuthStatus(context.Context, string) (accounts.GlabAuth, error)
	SetGlabAuth(context.Context, string, string, string) error
	SetGlabDeviceAuth(context.Context, string, string, string) error
	DeleteGlabAuth(context.Context, string) error
}

type toolAuthRequest struct {
	Credential string `json:"credential"`
	Host       string `json:"host"`
	KeyName    string `json:"keyName"`
	User       string `json:"user"`
}

type giteaAuthView struct {
	Tool     string                      `json:"tool"`
	Accounts []accounts.GiteaAuthAccount `json:"accounts"`
}

func newGiteaAuthView(values []accounts.GiteaAuthAccount) giteaAuthView {
	if values == nil {
		values = []accounts.GiteaAuthAccount{}
	}
	return giteaAuthView{Tool: "gitea", Accounts: values}
}

func (s *Server) toolAuthRoutes() []route {
	return []route{
		{method: http.MethodGet, pattern: "/api/me/tool-auth", policy: authenticatedPolicy, handler: s.handleListToolAuth},
		{method: http.MethodGet, pattern: "/api/me/tool-auth/{tool}", policy: authenticatedPolicy, handler: s.handleGetToolAuth},
		{method: http.MethodPut, pattern: "/api/me/tool-auth/{tool}", policy: authenticatedPolicy, handler: s.handlePutToolAuth},
		{method: http.MethodDelete, pattern: "/api/me/tool-auth/{tool}", policy: authenticatedPolicy, handler: s.handleDeleteToolAuth},
		{method: http.MethodGet, pattern: "/api/me/tool-auth/{tool}/state", policy: authenticatedPolicy, handler: s.handleToolAuthState},
		{method: http.MethodPut, pattern: "/api/me/tool-auth/{tool}/methods/{method}", policy: authenticatedPolicy, handler: s.handleToolAuthSubmit},
		{method: http.MethodDelete, pattern: "/api/me/tool-auth/{tool}/identities", policy: authenticatedPolicy, handler: s.handleToolAuthRemove},
		{method: http.MethodPost, pattern: "/api/me/tool-auth/{tool}/flows", policy: authenticatedPolicy, handler: s.handleToolAuthBegin},
		{method: http.MethodGet, pattern: "/api/me/tool-auth/{tool}/flows/{flow}", policy: authenticatedPolicy, handler: s.handleToolAuthFlowStep},
		{method: http.MethodPost, pattern: "/api/me/tool-auth/{tool}/flows/{flow}", policy: authenticatedPolicy, handler: s.handleToolAuthFlowResume},
		{method: http.MethodDelete, pattern: "/api/me/tool-auth/{tool}/flows/{flow}", policy: authenticatedPolicy, handler: s.handleToolAuthFlowCancel},
	}
}

func (s *Server) handleListToolAuth(w http.ResponseWriter, r *http.Request) {
	userID, ok := s.toolAuthUser(w, r)
	if !ok {
		return
	}
	if s.toolAuthCatalog == nil {
		writeToolAuthCode(w, http.StatusServiceUnavailable, "tool_auth_unavailable")
		return
	}
	account, ok := s.identities.Account(userID)
	if !ok || !account.Provisioned || account.Deleted || account.Locked {
		writeToolAuthCode(w, http.StatusConflict, "account_not_ready")
		return
	}
	entries, err := s.toolAuthCatalog.Catalog(r.Context(), toolauth.Subject{
		UserID: userID, Account: account,
	})
	if err != nil {
		writeToolAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tools": entries})
}

func (s *Server) handleGetToolAuth(w http.ResponseWriter, r *http.Request) {
	userID, ok := s.toolAuthUser(w, r)
	if !ok {
		return
	}
	tool := accounts.ToolAuthID(r.PathValue("tool"))
	if tool == "gitea" {
		values, err := s.toolAuth.ListGiteaAuth(r.Context(), userID)
		if err != nil {
			writeToolAuthError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, newGiteaAuthView(values))
		return
	}
	status, err := s.toolAuth.ToolAuthStatus(r.Context(), userID, tool)
	if err != nil {
		writeToolAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handlePutToolAuth(w http.ResponseWriter, r *http.Request) {
	userID, ok := s.toolAuthUser(w, r)
	if !ok {
		return
	}
	var request toolAuthRequest
	if !decodeSSHKeyBody(w, r, &request) {
		return
	}
	tool := accounts.ToolAuthID(r.PathValue("tool"))
	if tool == "gitea" {
		if request.Credential != "" || request.Host == "" || request.KeyName == "" || request.User != "" {
			writeToolAuthCode(w, http.StatusBadRequest, "invalid_credential")
			return
		}
		values, err := s.toolAuth.SetGiteaSSHAuth(r.Context(), userID, request.Host, request.KeyName)
		if err != nil {
			writeToolAuthError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, newGiteaAuthView(values))
		return
	}
	if request.Credential == "" || request.Host != "" || request.KeyName != "" || request.User != "" {
		writeToolAuthCode(w, http.StatusBadRequest, "invalid_credential")
		return
	}
	if err := s.toolAuth.SetToolAuth(r.Context(), userID, tool, request.Credential); err != nil {
		writeToolAuthError(w, err)
		return
	}
	status, err := s.toolAuth.ToolAuthStatus(r.Context(), userID, tool)
	if err != nil {
		writeToolAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handleDeleteToolAuth(w http.ResponseWriter, r *http.Request) {
	userID, ok := s.toolAuthUser(w, r)
	if !ok {
		return
	}
	tool := accounts.ToolAuthID(r.PathValue("tool"))
	if tool == "gitea" {
		var request toolAuthRequest
		if !decodeSSHKeyBody(w, r, &request) {
			return
		}
		if request.Credential != "" || request.Host == "" || request.KeyName != "" || request.User == "" {
			writeToolAuthCode(w, http.StatusBadRequest, "invalid_credential")
			return
		}
		values, err := s.toolAuth.DeleteGiteaAuth(r.Context(), userID, request.Host, request.User)
		if err != nil {
			writeToolAuthError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, newGiteaAuthView(values))
		return
	}
	if err := s.toolAuth.DeleteToolAuth(r.Context(), userID, tool); err != nil {
		writeToolAuthError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) toolAuthUser(w http.ResponseWriter, r *http.Request) (string, bool) {
	if s.cfg == nil || !s.cfg.MultiUser {
		writeToolAuthCode(w, http.StatusConflict, "requires_multi_user")
		return "", false
	}
	if s.toolAuth == nil {
		writeToolAuthCode(w, http.StatusServiceUnavailable, "tool_auth_unavailable")
		return "", false
	}
	principal, ok := auth.PrincipalFrom(r.Context())
	if !ok {
		writeToolAuthCode(w, http.StatusUnauthorized, "unauthorized")
		return "", false
	}
	return principal.UserID, true
}

func writeToolAuthError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, accounts.ErrToolAuthUnsupported):
		writeToolAuthCode(w, http.StatusNotFound, "unsupported_tool")
	case errors.Is(err, accounts.ErrToolAuthInvalid):
		writeToolAuthCode(w, http.StatusBadRequest, "invalid_credential")
	case errors.Is(err, accounts.ErrSSHKeyMissing):
		writeToolAuthCode(w, http.StatusNotFound, "key_not_found")
	case errors.Is(err, accounts.ErrToolAuthExternal):
		writeToolAuthCode(w, http.StatusBadGateway, "tool_auth_upstream_failed")
	case errors.Is(err, accounts.ErrProvisioning):
		writeToolAuthCode(w, http.StatusConflict, "account_not_ready")
	case errors.Is(err, toolauth.ErrUnsupported):
		writeToolAuthCode(w, http.StatusNotFound, "unsupported_tool")
	case errors.Is(err, toolauth.ErrInvalid):
		writeToolAuthCode(w, http.StatusBadRequest, "invalid_credential")
	case errors.Is(err, toolauth.ErrNotFound):
		writeToolAuthCode(w, http.StatusNotFound, "identity_not_found")
	case errors.Is(err, toolauth.ErrExternal):
		writeToolAuthCode(w, http.StatusBadGateway, "tool_auth_upstream_failed")
	case errors.Is(err, toolauth.ErrFlowExpired):
		writeToolAuthCode(w, http.StatusGone, "flow_expired")
	case errors.Is(err, toolauth.ErrFlowBusy):
		writeToolAuthCode(w, http.StatusConflict, "flow_busy")
	default:
		writeToolAuthCode(w, http.StatusInternalServerError, "tool_auth_failed")
	}
}

func writeToolAuthCode(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code, "code": code})
}
