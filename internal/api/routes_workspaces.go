package api

import (
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

func (s *Server) workspaceRoutes() []route {
	return []route{
		{method: http.MethodGet, pattern: "/api/workspaces", policy: authenticatedPolicy, handler: s.handleListWorkspaces},
		{method: http.MethodPost, pattern: "/api/workspaces", policy: authenticatedPolicy, handler: s.handleCreateWorkspace},
		{method: http.MethodDelete, pattern: "/api/workspaces/{wsId}", policy: projectPolicy(identity.RoleOwner), handler: s.handleDeleteWorkspace},
		{method: http.MethodPatch, pattern: "/api/workspaces/{wsId}", policy: projectPolicy(identity.RoleOwner), handler: s.handleRenameWorkspace},
		{method: http.MethodPost, pattern: "/api/workspaces/{wsId}/provision", policy: projectPolicy(identity.RoleOwner), handler: s.handleRetryProjectProvisioning},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/sessions", policy: projectPolicy(identity.RoleFollower), handler: s.handleListWorkspaceSessions},
		{method: http.MethodPost, pattern: "/api/workspaces/{wsId}/sessions/adopt", policy: projectPolicy(identity.RoleOwner), handler: s.requireReadyProject(s.handleAdoptWorkspaceSession)},
		{method: http.MethodPost, pattern: "/api/workspaces/{wsId}/sessions/open", policy: projectPolicy(identity.RoleOwner), handler: s.requireReadyProject(s.handleOpenWorkspaceSession)},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/hooks", policy: projectPolicy(identity.RoleOwner), handler: s.handleGetProjectHooks},
		{method: http.MethodPatch, pattern: "/api/workspaces/{wsId}/hooks", policy: projectPolicy(identity.RoleOwner), handler: s.handlePatchProjectHooks},
		{method: http.MethodPut, pattern: "/api/workspaces/{wsId}/hooks", policy: projectPolicy(identity.RoleOwner), handler: s.handlePutProjectHooks},
		{method: http.MethodPost, pattern: "/api/workspaces/{wsId}/hooks/import", policy: projectPolicy(identity.RoleOwner), handler: s.handleImportProjectHooks},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/turn-display", policy: projectPolicy(identity.RoleOwner), handler: s.handleGetProjectTurnDisplay},
		{method: http.MethodPatch, pattern: "/api/workspaces/{wsId}/turn-display", policy: projectPolicy(identity.RoleOwner), handler: s.handlePatchProjectTurnDisplay},
	}
}
