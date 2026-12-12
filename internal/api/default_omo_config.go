package api

import (
	"errors"
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/defaults"
)

type defaultOmoConfigRequest struct {
	Content  string `json:"content"`
	Revision string `json:"revision"`
}

func (s *Server) handleGetDefaultOmoConfig(w http.ResponseWriter, _ *http.Request) {
	config, err := s.defaultOmoConfig.Get()
	if err != nil {
		s.writeDefaultOmoConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) handlePutDefaultOmoConfig(w http.ResponseWriter, r *http.Request) {
	var request defaultOmoConfigRequest
	if err := decodeJSON(r, &request); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	config, err := s.defaultOmoConfig.Set(request.Content, request.Revision)
	if err != nil {
		s.writeDefaultOmoConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) handleDeleteDefaultOmoConfig(w http.ResponseWriter, r *http.Request) {
	current, err := s.defaultOmoConfig.Get()
	if err != nil {
		s.writeDefaultOmoConfigError(w, err)
		return
	}
	if current.Exists {
		if err := s.defaultOmoConfig.Delete(current.Revision); err != nil {
			s.writeDefaultOmoConfigError(w, err)
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) writeDefaultOmoConfigError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, defaults.ErrInvalid):
		writeOmoConfigCode(w, http.StatusBadRequest, "invalid_config")
	case errors.Is(err, defaults.ErrConflict):
		writeOmoConfigCode(w, http.StatusConflict, "config_changed")
	default:
		s.logger.Error("default OmO config operation failed", "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
	}
}
