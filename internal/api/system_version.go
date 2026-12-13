package api

import (
	"net/http"
	"runtime"
)

func (s *Server) handleSystemVersion(w http.ResponseWriter, r *http.Request) {
	var version string
	var err error
	if s.cfg != nil && s.cfg.MultiUser {
		if s.supervisor == nil {
			writeError(w, http.StatusServiceUnavailable, "installation supervisor unavailable")
			return
		}
		version, err = s.supervisor.InstallationVersion(r.Context())
	} else {
		version, err = s.installedVersion(r.Context())
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Version        string `json:"version"`
		CanUpdate      bool   `json:"canUpdate"`
		ManagedByImage bool   `json:"managedByImage"`
	}{
		Version:        version,
		CanUpdate:      runtime.GOOS != "windows",
		ManagedByImage: s.managedByImage,
	})
}
