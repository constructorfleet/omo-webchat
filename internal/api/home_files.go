package api

import (
	"bytes"
	"context"
	"errors"
	"io/fs"
	"mime"
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// HomeFileController browses the caller's own home as that user, through
// the supervisor. Outside multi-user mode there are no per-user homes and the
// routes answer 404.
type HomeFileController interface {
	ListHome(context.Context, accounts.HomeRequest) (accounts.HomeListing, error)
	ReadHomeFile(context.Context, accounts.HomeRequest, int64) (accounts.HomeFile, error)
	RemoveHomeEntry(context.Context, accounts.HomeRequest) error
	HomeUsage(context.Context, string, bool) (accounts.HomeUsage, error)
}

// The home routes take the user from the session only: no route accepts a
// user id, and admin rights do not widen them.
func (s *Server) homeFileRoutes() []route {
	return []route{
		{method: http.MethodGet, pattern: "/api/me/home/fs/list", policy: authenticatedPolicy, handler: s.handleHomeList},
		{method: http.MethodGet, pattern: "/api/me/home/fs/read", policy: authenticatedPolicy, handler: s.handleHomeRead},
		{method: http.MethodGet, pattern: "/api/me/home/fs/raw", policy: authenticatedPolicy, handler: s.handleHomeRaw},
		{method: http.MethodGet, pattern: "/api/me/home/fs/download", policy: authenticatedPolicy, handler: s.handleHomeDownload},
		{method: http.MethodGet, pattern: "/api/me/home/fs/usage", policy: authenticatedPolicy, handler: s.handleHomeUsage},
		{method: http.MethodDelete, pattern: "/api/me/home/fs/entry", policy: authenticatedPolicy, handler: s.handleHomeDelete},
	}
}

func (s *Server) handleHomeList(w http.ResponseWriter, r *http.Request) {
	req, ok := s.homeRequest(w, r)
	if !ok {
		return
	}
	listing, err := s.homeFiles.ListHome(r.Context(), req)
	if err != nil {
		s.writeHomeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, listing)
}

func (s *Server) handleHomeRead(w http.ResponseWriter, r *http.Request) {
	req, ok := s.homeRequest(w, r)
	if !ok {
		return
	}
	file, err := s.homeFiles.ReadHomeFile(r.Context(), req, maxReadBytes)
	if errors.Is(err, accounts.ErrHomeFileTooLarge) {
		writeError(w, http.StatusRequestEntityTooLarge, "file too large to edit")
		return
	}
	if err != nil {
		s.writeHomeError(w, err)
		return
	}
	if isBinary(file.Content) {
		writeError(w, http.StatusUnsupportedMediaType, "binary file cannot be edited")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"content": string(file.Content), "size": len(file.Content)})
}

func (s *Server) handleHomeRaw(w http.ResponseWriter, r *http.Request) {
	file, ok := s.homeFileContent(w, r)
	if !ok {
		return
	}
	setRawFileHeaders(w, file.Name)
	http.ServeContent(w, r, file.Name, file.ModTime, bytes.NewReader(file.Content))
}

func (s *Server) handleHomeDownload(w http.ResponseWriter, r *http.Request) {
	file, ok := s.homeFileContent(w, r)
	if !ok {
		return
	}
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": file.Name}))
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeContent(w, r, file.Name, file.ModTime, bytes.NewReader(file.Content))
}

func (s *Server) handleHomeUsage(w http.ResponseWriter, r *http.Request) {
	req, ok := s.homeRequest(w, r)
	if !ok {
		return
	}
	usage, err := s.homeFiles.HomeUsage(r.Context(), req.UserID, req.Reveal)
	if err != nil {
		s.writeHomeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, usage)
}

func (s *Server) handleHomeDelete(w http.ResponseWriter, r *http.Request) {
	req, ok := s.homeRequest(w, r)
	if !ok {
		return
	}
	if err := s.homeFiles.RemoveHomeEntry(r.Context(), req); err != nil {
		s.writeHomeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// homeFileContent reads a whole file for raw and download; the supervisor
// frame caps it at privproto.MaxReadBytes.
func (s *Server) homeFileContent(w http.ResponseWriter, r *http.Request) (accounts.HomeFile, bool) {
	req, ok := s.homeRequest(w, r)
	if !ok {
		return accounts.HomeFile{}, false
	}
	file, err := s.homeFiles.ReadHomeFile(r.Context(), req, privproto.MaxReadBytes)
	if errors.Is(err, accounts.ErrHomeFileTooLarge) {
		writeError(w, http.StatusRequestEntityTooLarge, "file too large to download from the home browser")
		return accounts.HomeFile{}, false
	}
	if err != nil {
		s.writeHomeError(w, err)
		return accounts.HomeFile{}, false
	}
	return file, true
}

func (s *Server) homeRequest(w http.ResponseWriter, r *http.Request) (accounts.HomeRequest, bool) {
	if s.cfg == nil || !s.cfg.MultiUser || s.homeFiles == nil {
		writeError(w, http.StatusNotFound, "home files unavailable")
		return accounts.HomeRequest{}, false
	}
	principal, ok := auth.PrincipalFrom(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return accounts.HomeRequest{}, false
	}
	query := r.URL.Query()
	return accounts.HomeRequest{UserID: principal.UserID, Path: query.Get("path"), Reveal: query.Get("reveal") == "1"}, true
}

func (s *Server) writeHomeError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, accounts.ErrHomePathOutside):
		writeError(w, http.StatusForbidden, "path is outside your home")
	case errors.Is(err, accounts.ErrHomeRefused):
		writeError(w, http.StatusForbidden, "symlinks are not followed")
	case errors.Is(err, fs.ErrNotExist):
		writeError(w, http.StatusNotFound, "path not found")
	case errors.Is(err, accounts.ErrHomeWrongKind):
		writeError(w, http.StatusBadRequest, "wrong entry type for this operation")
	case errors.Is(err, accounts.ErrHomeRoot):
		writeError(w, http.StatusBadRequest, "the home itself cannot be deleted")
	case errors.Is(err, accounts.ErrLocalUser):
		writeError(w, http.StatusNotFound, "this account has no home")
	case errors.Is(err, accounts.ErrProvisioning):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "account_not_ready", "code": "account_not_ready"})
	default:
		s.logger.Error("home file operation failed", "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
	}
}
