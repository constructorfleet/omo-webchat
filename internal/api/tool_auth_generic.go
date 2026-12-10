package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

const maxToolAuthBodyBytes = 128 << 10

type toolAuthFieldsRequest struct {
	Fields map[string]string `json:"fields"`
}

type toolAuthBeginRequest struct {
	Method toolauth.MethodID `json:"method"`
	Fields map[string]string `json:"fields"`
}

type toolAuthRemoveRequest struct {
	Identity string `json:"identity"`
}

func (s *Server) handleToolAuthState(w http.ResponseWriter, r *http.Request) {
	subject, ok := s.toolAuthSubject(w, r)
	if !ok {
		return
	}
	state, err := s.toolAuthCatalog.Status(
		r.Context(), subject, toolauth.ToolID(r.PathValue("tool")),
	)
	if err != nil {
		writeToolAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (s *Server) handleToolAuthSubmit(w http.ResponseWriter, r *http.Request) {
	subject, ok := s.toolAuthSubject(w, r)
	if !ok {
		return
	}
	var request toolAuthFieldsRequest
	if !decodeToolAuthBody(w, r, &request) {
		return
	}
	state, err := s.toolAuthCatalog.Submit(
		r.Context(), subject, toolauth.ToolID(r.PathValue("tool")),
		toolauth.MethodID(r.PathValue("method")), request.Fields,
	)
	if err != nil {
		writeToolAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (s *Server) handleToolAuthRemove(w http.ResponseWriter, r *http.Request) {
	subject, ok := s.toolAuthSubject(w, r)
	if !ok {
		return
	}
	var request toolAuthRemoveRequest
	if !decodeToolAuthBody(w, r, &request) {
		return
	}
	if request.Identity == "" {
		writeToolAuthCode(w, http.StatusBadRequest, "invalid_credential")
		return
	}
	state, err := s.toolAuthCatalog.Remove(
		r.Context(), subject, toolauth.ToolID(r.PathValue("tool")), request.Identity,
	)
	if err != nil {
		writeToolAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, state)
}

func (s *Server) handleToolAuthBegin(w http.ResponseWriter, r *http.Request) {
	subject, ok := s.toolAuthSubject(w, r)
	if !ok {
		return
	}
	var request toolAuthBeginRequest
	if !decodeToolAuthBody(w, r, &request) {
		return
	}
	id, step, err := s.toolAuthCatalog.Begin(
		r.Context(), subject, toolauth.ToolID(r.PathValue("tool")),
		request.Method, request.Fields,
	)
	if err != nil {
		writeToolAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"flowId": id, "step": step})
}

func (s *Server) handleToolAuthFlowStep(w http.ResponseWriter, r *http.Request) {
	subject, ok := s.toolAuthSubject(w, r)
	if !ok {
		return
	}
	step, err := s.toolAuthCatalog.FlowStep(
		subject, toolauth.ToolID(r.PathValue("tool")),
		toolauth.FlowID(r.PathValue("flow")),
	)
	if err != nil {
		writeToolAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, step)
}

func (s *Server) handleToolAuthFlowResume(w http.ResponseWriter, r *http.Request) {
	subject, ok := s.toolAuthSubject(w, r)
	if !ok {
		return
	}
	var request toolAuthFieldsRequest
	if !decodeToolAuthBody(w, r, &request) {
		return
	}
	step, err := s.toolAuthCatalog.FlowResume(
		r.Context(), subject, toolauth.ToolID(r.PathValue("tool")),
		toolauth.FlowID(r.PathValue("flow")), request.Fields,
	)
	if err != nil {
		writeToolAuthError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, step)
}

func (s *Server) handleToolAuthFlowCancel(w http.ResponseWriter, r *http.Request) {
	subject, ok := s.toolAuthSubject(w, r)
	if !ok {
		return
	}
	if err := s.toolAuthCatalog.FlowCancel(
		r.Context(), subject, toolauth.ToolID(r.PathValue("tool")),
		toolauth.FlowID(r.PathValue("flow")),
	); err != nil {
		writeToolAuthError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) toolAuthSubject(
	w http.ResponseWriter,
	r *http.Request,
) (toolauth.Subject, bool) {
	userID, ok := s.toolAuthUser(w, r)
	if !ok {
		return toolauth.Subject{}, false
	}
	if s.toolAuthCatalog == nil {
		writeToolAuthCode(w, http.StatusServiceUnavailable, "tool_auth_unavailable")
		return toolauth.Subject{}, false
	}
	account, ok := s.identities.Account(userID)
	if !ok || !account.Provisioned || account.Deleted || account.Locked {
		writeToolAuthCode(w, http.StatusConflict, "account_not_ready")
		return toolauth.Subject{}, false
	}
	return toolauth.Subject{UserID: userID, Account: account}, true
}

func decodeToolAuthBody(w http.ResponseWriter, r *http.Request, target any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxToolAuthBodyBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(target); err != nil {
		writeToolAuthCode(w, http.StatusBadRequest, "invalid_credential")
		return false
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		writeToolAuthCode(w, http.StatusBadRequest, "invalid_credential")
		return false
	}
	return true
}
