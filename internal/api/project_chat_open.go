package api

import (
	"context"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

func (s *Server) prepareProjectChatOpen(ctx context.Context, request wsbridge.ProjectOpenRequest) error {
	if !s.projectReady(request.ProjectID) {
		return wsbridge.ErrProjectProvisioning
	}
	chat, err := s.cursors.GetChat(request.ChatID)
	if err != nil || chat.WorkspaceID != request.ProjectID {
		return cursorstore.ErrNotFound
	}
	workspace, err := s.cursors.GetWorkspace(request.ProjectID)
	if err != nil {
		return cursorstore.ErrNotFound
	}
	s.projectHooksMu.Lock()
	err = s.writeProjectHookRuntimeConfig(ctx, workspace)
	s.projectHooksMu.Unlock()
	if err != nil {
		return err
	}
	worktreePath := filepath.Join(workspace.Path, ".omo", "worktrees", chat.ID)
	if filepath.Clean(chat.CWD) == filepath.Clean(worktreePath) {
		if err := s.verifyProjectWorktree(ctx, workspace, chat.ID); err != nil {
			return err
		}
	}
	ready, err := s.projectLifecycle.BeforeOpen(ctx, request.ProjectID, request.UserID)
	if err != nil {
		return err
	}
	if !ready {
		return wsbridge.ErrEngineRestartRequired
	}
	return nil
}
