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
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return projecthooks.Result{}, err
	}
	return s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path, Hooks: ids,
	})
}

func (s *Server) projectOwnerAccount(workspaceID string) (identity.Account, error) {
	if s.supervisor == nil || s.identities == nil {
		return identity.Account{}, errors.New("project worker unavailable")
	}
	// ProjectMembers is sorted by principal. Only explicit user owners
	// qualify, not an implicit admin or an editor who created the chat.
	for _, member := range s.identities.ProjectMembers(workspaceID) {
		if member.Role != identity.RoleOwner.String() {
			continue
		}
		user, ok := s.identities.User(member.ID)
		if !ok || user.Disabled {
			continue
		}
		account, ok := s.identities.Account(member.ID)
		if ok && account.Provisioned && !account.Locked && !account.Deleted {
			return account, nil
		}
	}
	return identity.Account{}, errors.New("no active project owner account")
}

func (s *Server) projectOwnerUsername(workspaceID string) (string, error) {
	account, err := s.projectOwnerAccount(workspaceID)
	if err != nil {
		return "", err
	}
	return account.Username, nil
}

type projectHookSetting struct {
	projecthooks.Definition
	Enabled bool `json:"enabled"`
}

type projectHookCatalog struct {
	Hooks            []projectHookSetting  `json:"hooks"`
	Bundles          []projecthooks.Bundle `json:"bundles"`
	NativeConfigPath string                `json:"nativeConfigPath"`
	RulesPath        string                `json:"rulesPath"`
}

func (s *Server) handleGetProjectHooks(w http.ResponseWriter, r *http.Request) {
	ws := projectFrom(r.Context()).workspace
	s.projectHooksMu.Lock()
	err := s.writeProjectHookRuntimeConfig(r.Context(), ws)
	s.projectHooksMu.Unlock()
	if err != nil {
		s.logger.ErrorContext(r.Context(), "syncing project hook runtime config failed", "workspace_id", ws.ID, "err", err)
		writeError(w, http.StatusInternalServerError, "failed to load project hooks")
		return
	}
	enabled := s.cursors.ProjectHooks(ws.ID)
	definitions := projecthooks.Definitions()
	settings := make([]projectHookSetting, 0, len(definitions))
	for _, definition := range definitions {
		settings = append(settings, projectHookSetting{
			Definition: definition,
			Enabled:    slices.Contains(enabled, definition.ID),
		})
	}
	writeJSON(w, http.StatusOK, projectHookCatalog{
		Hooks:            settings,
		Bundles:          projecthooks.Bundles(),
		NativeConfigPath: projectHooksConfigPath,
		RulesPath:        ".omo/rules",
	})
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
	if !slices.Contains(projecthooks.AllIDs(), body.ID) {
		writeError(w, http.StatusBadRequest, "unknown project hook")
		return
	}
	ws := projectFrom(r.Context()).workspace
	s.projectHooksMu.Lock()
	previous := s.cursors.ProjectHooks(ws.ID)
	if err := s.cursors.SetProjectHook(ws.ID, body.ID, *body.Enabled); err != nil {
		s.projectHooksMu.Unlock()
		s.writeStoreError(w, err)
		return
	}
	if err := s.persistProjectHookSelection(r.Context(), projectHookSelectionUpdate{
		Workspace: ws,
		Previous:  previous,
	}); err != nil {
		s.projectHooksMu.Unlock()
		s.writeProjectHookConfigError(w, r, err)
		return
	}
	s.projectHooksMu.Unlock()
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
	known := projecthooks.AllIDs()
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
	ws := projectFrom(r.Context()).workspace
	s.projectHooksMu.Lock()
	previous := s.cursors.ProjectHooks(ws.ID)
	if err := s.cursors.ReplaceProjectHooks(ws.ID, normalized); err != nil {
		s.projectHooksMu.Unlock()
		s.writeStoreError(w, err)
		return
	}
	if err := s.persistProjectHookSelection(r.Context(), projectHookSelectionUpdate{
		Workspace: ws,
		Previous:  previous,
	}); err != nil {
		s.projectHooksMu.Unlock()
		s.writeProjectHookConfigError(w, r, err)
		return
	}
	s.projectHooksMu.Unlock()
	s.handleGetProjectHooks(w, r)
}

func (s *Server) handleImportProjectHooks(w http.ResponseWriter, r *http.Request) {
	ws := projectFrom(r.Context()).workspace
	if err := s.importProjectHookRuntimeConfig(r.Context(), ws); err != nil {
		s.writeProjectHookConfigError(w, r, err)
		return
	}
	s.handleGetProjectHooks(w, r)
}
