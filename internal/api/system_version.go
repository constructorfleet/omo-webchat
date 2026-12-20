package api

import (
	"net/http"
)

func (s *Server) handleSystemVersion(w http.ResponseWriter, r *http.Request) {
	policy := s.systemUpdatePolicy()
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
		UpdatePolicy   string `json:"updatePolicy"`
	}{
		Version:        version,
		CanUpdate:      policy == systemUpdateViaSupervisor,
		ManagedByImage: s.managedByImage,
		UpdatePolicy:   string(policy),
	})
}
