package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"runtime"
	"time"
)

const installationUpdateTimeout = 10 * time.Minute

type systemUpdatePolicy string

const (
	systemUpdateViaSupervisor     systemUpdatePolicy = "supervisor"
	systemUpdateViaImage          systemUpdatePolicy = "update_via_image"
	systemUpdateViaWebchatRelease systemUpdatePolicy = "update_via_webchat_release"
	systemUpdateUnsupported       systemUpdatePolicy = "unsupported"
)

func (s *Server) systemUpdatePolicy() systemUpdatePolicy {
	if s.managedByImage {
		return systemUpdateViaImage
	}
	if s.cfg == nil || !s.cfg.MultiUser {
		return systemUpdateViaWebchatRelease
	}
	if runtime.GOOS == "windows" {
		return systemUpdateUnsupported
	}
	return systemUpdateViaSupervisor
}

func (p systemUpdatePolicy) refusalMessage() string {
	switch p {
	case systemUpdateViaImage:
		return "Update the webchat container image through your deployment process, then restart webchat."
	case systemUpdateViaWebchatRelease:
		return "Install and select the matching webchat release and approved engine, then restart webchat."
	case systemUpdateUnsupported:
		return "In-place installation updates are unsupported on this platform."
	case systemUpdateViaSupervisor:
		return ""
	default:
		return "Installation update policy is unavailable."
	}
}

func decodeEmptyObjectRequest(w http.ResponseWriter, r *http.Request) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var request *struct{}
	if err := decoder.Decode(&request); err != nil || request == nil {
		writeError(w, http.StatusBadRequest, "expected an empty JSON object")
		return false
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		writeError(w, http.StatusBadRequest, "expected a single empty JSON object")
		return false
	}
	return true
}

func (s *Server) handleSystemUpdate(w http.ResponseWriter, r *http.Request) {
	// There is deliberately no command, argument, package, or version input.
	// Require exactly one empty JSON object rather than silently ignoring fields.
	if !decodeEmptyObjectRequest(w, r) {
		return
	}
	policy := s.systemUpdatePolicy()
	if policy != systemUpdateViaSupervisor {
		writeJSON(w, http.StatusConflict, map[string]string{
			"code":  string(policy),
			"error": policy.refusalMessage(),
		})
		return
	}
	if !s.updateMu.TryLock() {
		writeError(w, http.StatusConflict, "installation update already running")
		return
	}
	defer s.updateMu.Unlock()
	// A closed tab must not interrupt npm's reification of the installed package.
	// Server shutdown and this deadline still cancel the entire installer tree.
	ctx, cancel := context.WithTimeout(s.ctx, installationUpdateTimeout)
	defer cancel()
	if s.supervisor == nil {
		writeError(w, http.StatusServiceUnavailable, "installation supervisor unavailable")
		return
	}
	err := s.supervisor.UpdateInstallation(ctx)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, context.DeadlineExceeded) {
			status = http.StatusGatewayTimeout
		} else if errors.Is(err, context.Canceled) {
			status = http.StatusServiceUnavailable
		}
		writeError(w, status, err.Error())
		return
	}
	// The running daemon and this webchat process retain their current code.
	version, err := s.supervisor.InstallationVersion(ctx)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, struct {
		RestartRequired bool   `json:"restartRequired"`
		Version         string `json:"version"`
	}{RestartRequired: true, Version: version})
}
