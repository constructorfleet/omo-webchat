package api

import (
	"context"
	"errors"
	"net/http"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func (s *Server) runNewSessionHooks(ctx context.Context, ws cursorstore.Workspace) projecthooks.Result {
	enabled := s.cursors.ProjectHooks(ws.ID)
	// Drop stale persisted IDs and preserve registry order.
	ids := slices.DeleteFunc(projecthooks.IDs(), func(id string) bool { return !slices.Contains(enabled, id) })
	if len(ids) == 0 {
		return projecthooks.Result{}
	}
	ctx, cancel := context.WithTimeout(ctx, projecthooks.Timeout)
	defer cancel()
	result, err := s.runProjectHooks(ctx, ws, ids)
	if err != nil || !result.ValidFor(ids) {
		result = projecthooks.Result{Failed: ids}
	}
	if len(result.Failed) > 0 {
		s.logger.WarnContext(ctx, "new session hooks failed", "workspace_id", ws.ID, "hooks", result.Failed)
	}
	return result
}

func (s *Server) runProjectHooks(ctx context.Context, ws cursorstore.Workspace, ids []string) (projecthooks.Result, error) {
	if !s.cfg.MultiUser {
		return projecthooks.Run(ctx, "git", ws.Path, false, ids)
	}
	if s.supervisor == nil || s.identities == nil {
		return projecthooks.Result{}, errors.New("project worker unavailable")
	}
	// ProjectMembers is sorted by principal. Only explicit user owners
	// qualify, not an implicit admin or an editor who created the chat.
	for _, member := range s.identities.ProjectMembers(ws.ID) {
		if member.Role != identity.RoleOwner.String() {
			continue
		}
		user, ok := s.identities.User(member.ID)
		if !ok || user.Disabled {
			continue
		}
		account, ok := s.identities.Account(member.ID)
		if ok && account.Provisioned && !account.Locked && !account.Deleted {
			return s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
				Username: account.Username, Path: ws.Path, Hooks: ids,
			})
		}
	}
	return projecthooks.Result{}, errors.New("no active project owner account")
}

type projectHookSetting struct {
	ID      string `json:"id"`
	Enabled bool   `json:"enabled"`
}

func (s *Server) handleGetProjectHooks(w http.ResponseWriter, r *http.Request) {
	enabled := s.cursors.ProjectHooks(projectFrom(r.Context()).workspace.ID)
	ids := projecthooks.IDs()
	settings := make([]projectHookSetting, 0, len(ids))
	for _, id := range ids {
		settings = append(settings, projectHookSetting{id, slices.Contains(enabled, id)})
	}
	writeJSON(w, http.StatusOK, settings)
}

func (s *Server) handlePatchProjectHooks(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID      string `json:"id"`
		Enabled *bool  `json:"enabled"`
	}
	if decodeJSON(r, &body) != nil || body.Enabled == nil {
		writeError(w, http.StatusBadRequest, "invalid project hook settings")
		return
	}
	if !slices.Contains(projecthooks.IDs(), body.ID) {
		writeError(w, http.StatusBadRequest, "unknown project hook")
		return
	}
	if err := s.cursors.SetProjectHook(projectFrom(r.Context()).workspace.ID, body.ID, *body.Enabled); err != nil {
		s.writeStoreError(w, err)
		return
	}
	s.handleGetProjectHooks(w, r)
}

func (s *Server) handlePutProjectHooks(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if decodeJSON(r, &body) != nil || body.IDs == nil {
		writeError(w, http.StatusBadRequest, "invalid project hook selection")
		return
	}
	known := projecthooks.IDs()
	selected := make(map[string]bool, len(body.IDs))
	for _, id := range body.IDs {
		if !slices.Contains(known, id) || selected[id] {
			writeError(w, http.StatusBadRequest, "invalid project hook selection")
			return
		}
		selected[id] = true
	}
	normalized := make([]string, 0, len(selected))
	for _, id := range known {
		if selected[id] {
			normalized = append(normalized, id)
		}
	}
	if err := s.cursors.ReplaceProjectHooks(projectFrom(r.Context()).workspace.ID, normalized); err != nil {
		s.writeStoreError(w, err)
		return
	}
	s.handleGetProjectHooks(w, r)
}
