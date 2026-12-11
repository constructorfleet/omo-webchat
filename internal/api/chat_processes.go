package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

const (
	processListTimeout      = 5 * time.Second
	processTerminateTimeout = 20 * time.Second
)

// chatProcessesResponse is the chat's process tree. Live is false while no
// engine session serves the chat; Available is false when the engine serving
// it lacks the process extension (it loads on the engine's next start).
type chatProcessesResponse struct {
	Live      bool `json:"live"`
	Available bool `json:"available"`
	session.ProcessSnapshot
}

type terminateProcessesRequest struct {
	SessionID string `json:"sessionId"`
	ID        string `json:"id,omitempty"`
}

func (s *Server) handleGetChatProcesses(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	idle := chatProcessesResponse{Available: true, ProcessSnapshot: session.ProcessSnapshot{At: time.Now().UnixMilli(), Owners: []session.ProcessOwner{}}}
	live, ok := s.manager.Get(chatFrom(r.Context()).ID)
	if !ok {
		writeJSON(w, http.StatusOK, idle)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), processListTimeout)
	defer cancel()
	snapshot, err := live.Processes(ctx)
	switch {
	case err == nil:
		writeJSON(w, http.StatusOK, chatProcessesResponse{Live: true, Available: true, ProcessSnapshot: snapshot})
	case errors.Is(err, session.ErrProcessControlUnavailable):
		idle.Live, idle.Available = true, false
		writeJSON(w, http.StatusOK, idle)
	case errors.Is(err, session.ErrSessionResumable):
		writeJSON(w, http.StatusOK, idle)
	default:
		s.writeProcessError(w, r, "listing chat processes failed", err)
	}
}

func (s *Server) handleGetChatProcessOutput(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	live, ok := s.manager.Get(chatFrom(r.Context()).ID)
	if !ok {
		writeError(w, http.StatusNotFound, "not found")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), processListTimeout)
	defer cancel()
	query := r.URL.Query()
	output, err := live.PeekProcess(ctx, query.Get("sessionId"), query.Get("id"))
	if err != nil {
		s.writeProcessError(w, r, "reading chat process output failed", err)
		return
	}
	writeJSON(w, http.StatusOK, output)
}

func (s *Server) handleTerminateChatProcesses(w http.ResponseWriter, r *http.Request) {
	var request terminateProcessesRequest
	if err := decodeJSON(r, &request); err != nil || request.SessionID == "" {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	live, ok := s.manager.Get(chatFrom(r.Context()).ID)
	if !ok {
		writeError(w, http.StatusConflict, "chat is not running")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), processTerminateTimeout)
	defer cancel()
	result, err := live.TerminateProcesses(ctx, request.SessionID, request.ID)
	if err != nil {
		s.writeProcessError(w, r, "terminating chat processes failed", err)
		return
	}
	s.logger.Info("terminated chat processes", "chat_id", chatFrom(r.Context()).ID, "owner", request.SessionID, "process", request.ID, "results", len(result.Results))
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) writeProcessError(w http.ResponseWriter, r *http.Request, message string, err error) {
	switch {
	case errors.Is(err, r.Context().Err()):
	case errors.Is(err, session.ErrProcessNotFound):
		writeError(w, http.StatusNotFound, "not found")
	case errors.Is(err, session.ErrProcessControlUnavailable):
		writeError(w, http.StatusConflict, "process control unavailable")
	case errors.Is(err, session.ErrSessionResumable):
		writeError(w, http.StatusConflict, "chat is not running")
	default:
		s.logger.Error(message, "chat_id", chatFrom(r.Context()).ID, "err", err)
		writeError(w, http.StatusBadGateway, "engine unavailable")
	}
}
