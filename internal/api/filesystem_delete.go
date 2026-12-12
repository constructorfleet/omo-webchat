package api

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
)

func (s *Server) deleteScopedFile(w http.ResponseWriter, target scopedFS) {
	parent, err := target.root.OpenRoot(filepath.Dir(target.relative))
	if err != nil {
		s.writeFsError(w, err)
		return
	}
	defer parent.Close()
	leaf := filepath.Base(target.relative)
	info, err := parent.Stat(leaf)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			writeError(w, http.StatusNotFound, "file not found")
			return
		}
		s.writeFsError(w, err)
		return
	}
	if info.IsDir() {
		writeError(w, http.StatusBadRequest, "path is a directory")
		return
	}
	if err := parent.Remove(leaf); err != nil {
		s.writeFsError(w, err)
		return
	}
	if dir, err := parent.Open("."); err == nil {
		_ = dir.Sync()
		_ = dir.Close()
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeleteFile(w http.ResponseWriter, r *http.Request) {
	target, err := openScopedFS(s.cfg.Root, r.URL.Query().Get("path"))
	if err != nil {
		s.writeScopedPathError(w, err)
		return
	}
	defer target.root.Close()
	s.deleteScopedFile(w, target)
}

func (s *Server) handleProjectDeleteFile(w http.ResponseWriter, r *http.Request) {
	target, err := s.openProjectFS(r, r.URL.Query().Get("path"))
	if err != nil {
		s.writeScopedPathError(w, err)
		return
	}
	defer target.root.Close()
	s.deleteScopedFile(w, target)
}
