package api

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func (s *Server) handleWorkspaceStorage(w http.ResponseWriter, r *http.Request) {
	workspace := projectFrom(r.Context()).workspace
	now := s.now
	if now == nil {
		now = time.Now
	}
	usage := (workspaceruntime.Accounting{Now: now}).Measure(r.Context(), []workspaceruntime.StorageRoot{{Path: workspace.Path, Kind: workspaceruntime.StorageShared, Workspace: true}})
	writeJSON(w, http.StatusOK, usage)
}

func (s *Server) handleUserStorage(w http.ResponseWriter, r *http.Request) {
	principal := principalFromRequest(r)
	home, ownerKey := "", "local"
	if s.cfg.MultiUser {
		if account, ok := s.identities.Account(principal.UserID); ok && account.Provisioned && !account.Locked {
			home = account.Home
			ownerKey = fmt.Sprintf("%s-%d", account.Username, account.UID)
		}
	} else if s.singleUser() {
		// Failure to resolve HOME is represented as unavailable by the scanner.
		resolved, err := os.UserHomeDir()
		if err == nil {
			home = resolved
		}
	}
	roots := []workspaceruntime.StorageRoot{{Path: home, Kind: workspaceruntime.StorageHome}}
	if home != "" {
		for _, workspace := range s.cursors.ListWorkspaces() {
			if s.projectRole(principal, workspace.ID) == identity.RoleNone {
				continue
			}
			roots = append(roots, workspaceruntime.StorageRoot{Path: filepath.Join(workspace.Path, ".omo", "webchat-runtime", "v1", ownerKey), Kind: workspaceruntime.StorageRuntime, Optional: true})
		}
	}
	now := s.now
	if now == nil {
		now = time.Now
	}
	usage := (workspaceruntime.Accounting{Now: now}).Measure(r.Context(), roots)
	writeJSON(w, http.StatusOK, usage)
}
