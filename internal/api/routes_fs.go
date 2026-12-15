package api

import (
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

// The --root picker pair (browse, mkdir) serves every signed-in user; every
// other global file route is admin-only. /api/admin/fs is the admin console's
// system-wide browser, rooted at --system-files-root rather than --root.
func (s *Server) fsRoutes() []route {
	system := s.systemFiles()
	return []route{
		{method: http.MethodGet, pattern: "/api/admin/fs/list", policy: adminPolicy, handler: system.list},
		{method: http.MethodGet, pattern: "/api/admin/fs/read", policy: adminPolicy, handler: system.read},
		{method: http.MethodGet, pattern: "/api/admin/fs/raw", policy: adminPolicy, handler: system.raw},
		{method: http.MethodGet, pattern: "/api/admin/fs/download", policy: adminPolicy, handler: system.download},
		{method: http.MethodPost, pattern: "/api/admin/fs/write", policy: adminPolicy, handler: system.write},
		{method: http.MethodPost, pattern: "/api/admin/fs/mkdir", policy: adminPolicy, handler: system.mkdir},
		{method: http.MethodDelete, pattern: "/api/admin/fs/entry", policy: adminPolicy, handler: system.remove},
		{method: http.MethodGet, pattern: "/api/fs/browse", policy: pickerPolicy(), handler: s.handleBrowse},
		{method: http.MethodPost, pattern: "/api/fs/mkdir", policy: pickerPolicy(), handler: s.handleMakeDir},
		{method: http.MethodGet, pattern: "/api/fs/list", policy: adminPolicy, handler: s.handleList},
		{method: http.MethodGet, pattern: "/api/fs/download", policy: adminPolicy, handler: s.handleDownload},
		{method: http.MethodGet, pattern: "/api/fs/read", policy: adminPolicy, handler: s.handleReadFile},
		{method: http.MethodGet, pattern: "/api/fs/search", policy: adminPolicy, handler: s.handleSearch},
		{method: http.MethodPost, pattern: "/api/fs/write", policy: adminPolicy, handler: s.handleWriteFile},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/fs/browse", policy: projectFilesReadPolicy(), handler: s.handleProjectBrowse},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/fs/list", policy: projectFilesReadPolicy(), handler: s.handleProjectList},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/fs/download", policy: projectFilesReadPolicy(), handler: s.projectFiles().download},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/fs/read", policy: projectFilesReadPolicy(), handler: s.projectFiles().read},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/fs/raw", policy: projectFilesReadPolicy(), handler: s.projectFiles().raw},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/fs/search", policy: projectFilesReadPolicy(), handler: s.handleProjectSearch},
		{method: http.MethodPost, pattern: "/api/workspaces/{wsId}/fs/write", policy: projectPolicy(identity.RoleEditor), handler: s.projectFiles().write},
		{method: http.MethodPost, pattern: "/api/workspaces/{wsId}/fs/mkdir", policy: projectPolicy(identity.RoleEditor), handler: s.projectFiles().mkdir},
	}
}
