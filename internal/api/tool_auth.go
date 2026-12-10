package api

import (
	"context"
	"errors"
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
)

type ToolAuthController interface {
	ToolAuthStatus(context.Context, string, accounts.ToolAuthID) (accounts.ToolAuth, error)
	SetToolAuth(context.Context, string, accounts.ToolAuthID, string) error
	DeleteToolAuth(context.Context, string, accounts.ToolAuthID) error
}

type toolAuthRequest struct {
	Credential string `json:"credential"`
}

func (s *Server) toolAuthRoutes() []route {
	return []route{
		{method: http.MethodGet, pattern: "/api/me/tool-auth/{tool}", policy: authenticatedPolicy, handler: s.handleGetToolAuth},
		{method: http.MethodPut, pattern: "/api/me/tool-auth/{tool}", policy: authenticatedPolicy, handler: s.handlePutToolAuth},
		{method: http.MethodDelete, pattern: "/api/me/tool-auth/{tool}", policy: authenticatedPolicy, handler: s.handleDeleteToolAuth},
	}
}

func (s *Server) handleGetToolAuth(w http.ResponseWriter, r *http.Request) {
	userID, ok := s.toolAuthUser(w, r)
	if !ok {
		return
	}
	status, err := s.toolAuth.ToolAuthStatus(r.Context(), userID, accounts.ToolAuthID(r.PathValue("tool")))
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
	if request.Credential == "" {
		writeToolAuthCode(w, http.StatusBadRequest, "invalid_credential")
		return
	}
	tool := accounts.ToolAuthID(r.PathValue("tool"))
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
	if err := s.toolAuth.DeleteToolAuth(r.Context(), userID, accounts.ToolAuthID(r.PathValue("tool"))); err != nil {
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
	case errors.Is(err, accounts.ErrProvisioning):
		writeToolAuthCode(w, http.StatusConflict, "account_not_ready")
	default:
		writeToolAuthCode(w, http.StatusInternalServerError, "tool_auth_failed")
	}
}

func writeToolAuthCode(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code, "code": code})
}
