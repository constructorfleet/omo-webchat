package api

import (
	"net/http"
	"path/filepath"
	"strings"
)

func (s *Server) handleProjectSearch(w http.ResponseWriter, r *http.Request) {
	target, err := s.openProjectFS(r, r.URL.Query().Get("path"))
	if err != nil {
		s.writeScopedPathError(w, err)
		return
	}
	defer target.root.Close()
	query := strings.TrimSpace(strings.ToLower(r.URL.Query().Get("q")))
	root := searchFilesystem{fs: target.root.FS(), base: target.base, private: target.private}
	start := filepath.ToSlash(target.relative)
	var results []fileSearchResult
	if query == "" {
		results = recentFilesFS(root, start)
	} else {
		results = searchFilesInFS(root, start, query)
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": scopedDisplayPath(r, target), "results": results})
}
