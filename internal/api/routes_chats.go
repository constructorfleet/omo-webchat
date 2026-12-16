package api

import (
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

func (s *Server) chatRoutes() []route {
	const chat = "/api/workspaces/{wsId}/chats/{chatId}"
	return []route{
		{method: http.MethodPost, pattern: "/api/workspaces/{wsId}/chats", policy: projectPolicy(identity.RoleEditor), handler: s.handleCreateChat},
		{method: http.MethodPost, pattern: chat + "/takeover", policy: chatPolicy(identity.RoleOwner), handler: s.handleTakeoverChat},
		{method: http.MethodDelete, pattern: chat, policy: editorOwnChatOrOwnerPolicy, handler: s.handleDeleteChat},
		{method: http.MethodPatch, pattern: chat, policy: chatPolicy(identity.RoleEditor), handler: s.handleRenameChat},
		{method: http.MethodPost, pattern: chat + "/touch", policy: followerTouchNoopPolicy, handler: s.handleTouchChat},
		{method: http.MethodGet, pattern: chat + "/activity", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatActivity},
		{method: http.MethodGet, pattern: chat + "/history", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatHistory},
		{method: http.MethodGet, pattern: chat + "/tasks", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatTasks},
		{method: http.MethodGet, pattern: chat + "/tasks/{taskId}/transcript", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatTaskTranscript},
		{method: http.MethodGet, pattern: chat + "/tasks/{taskId}/activity", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatTaskActivity},
		{method: http.MethodGet, pattern: chat + "/files/list", policy: chatFilesReadPolicy(), handler: s.handleProjectList},
		{method: http.MethodGet, pattern: chat + "/files/download", policy: chatFilesReadPolicy(), handler: s.projectFiles().download},
		{method: http.MethodGet, pattern: chat + "/files/read", policy: chatFilesReadPolicy(), handler: s.projectFiles().read},
		{method: http.MethodGet, pattern: chat + "/files/search", policy: chatFilesReadPolicy(), handler: s.handleProjectSearch},
		{method: http.MethodGet, pattern: chat + "/files/raw", policy: chatFilesReadPolicy(), handler: s.projectFiles().raw},
		{method: http.MethodGet, pattern: chat + "/files/diff", policy: chatFilesReadPolicy(), handler: s.handleChatWorktreeDiff},
		{method: http.MethodPost, pattern: chat + "/files/write", policy: chatFilesWritePolicy(), handler: s.projectFiles().write},
		{method: http.MethodPost, pattern: chat + "/files/mkdir", policy: chatFilesWritePolicy(), handler: s.projectFiles().mkdir},
		{method: http.MethodGet, pattern: chat + "/dag-runs", policy: chatPolicy(identity.RoleFollower), handler: s.handleListChatDagRuns},
		{method: http.MethodGet, pattern: chat + "/dag-runs/{runId}", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatDagRun},
		{method: http.MethodGet, pattern: chat + "/goal", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatGoal},
		{method: http.MethodGet, pattern: chat + "/processes", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatProcesses},
		{method: http.MethodGet, pattern: chat + "/processes/output", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatProcessOutput},
		{method: http.MethodPost, pattern: chat + "/processes/terminate", policy: chatExecutionPolicy(identity.RoleEditor), handler: s.handleTerminateChatProcesses},
		{method: http.MethodGet, pattern: chat + "/media", policy: chatExecutionPolicy(identity.RoleFollower), handler: s.handleGetChatMedia},
		{method: http.MethodPost, pattern: chat + "/upload", policy: chatPolicy(identity.RoleEditor), handler: s.handleUpload},
		{method: http.MethodGet, pattern: chat + "/turn-display", policy: chatPolicy(identity.RoleFollower), handler: s.handleGetChatTurnDisplay},
		{method: http.MethodPatch, pattern: chat + "/turn-display", policy: chatPolicy(identity.RoleEditor), handler: s.handlePatchChatTurnDisplay},
	}
}
