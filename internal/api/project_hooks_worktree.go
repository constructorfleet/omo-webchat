package api

import (
	"context"
	"errors"
	"net/http"
	"path/filepath"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func (s *Server) createProjectWorktree(ctx context.Context, ws cursorstore.Workspace, sessionID string) (projecthooks.WorktreeResult, error) {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.WorktreeTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.CreateWorktree(ctx, "git", ws.Path, sessionID, false)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return projecthooks.WorktreeResult{}, err
	}
	result, err := s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path, WorktreeID: sessionID, WorktreeAction: privproto.ProjectWorktreeCreate,
	})
	if err != nil {
		return projecthooks.WorktreeResult{}, err
	}
	expected := filepath.Join(ws.Path, ".omo", "worktrees", sessionID)
	return projecthooks.WorktreeResult{Path: expected, Created: result.WorktreeCreated}, nil
}

func (s *Server) removeProjectWorktree(ctx context.Context, ws cursorstore.Workspace, sessionID string) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.WorktreeTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.RemoveWorktree(ctx, "git", ws.Path, sessionID, false)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path, WorktreeID: sessionID, WorktreeAction: privproto.ProjectWorktreeRemove,
	})
	return err
}

func (s *Server) purgeProjectSessionArtifacts(ctx context.Context, ws cursorstore.Workspace, sessionID string, retentionDays int) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.SessionDeleteTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.PurgeSessionArtifacts(ctx, ws.Path, sessionID, retentionDays)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path,
		SessionID: sessionID, SessionAction: privproto.ProjectArtifactPurge,
		RetentionDays: retentionDays,
	})
	return err
}

func (s *Server) pruneProjectSessionMemory(ctx context.Context, ws cursorstore.Workspace, sessionID string) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.SessionDeleteTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.PruneSessionMemory(ctx, ws.Path, sessionID)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path,
		SessionID: sessionID, SessionAction: privproto.ProjectMemoryPrune,
	})
	return err
}

func (s *Server) cleanupProjectSessionLeases(ctx context.Context, ws cursorstore.Workspace, sessionID string) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.SessionDeleteTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.CleanupSessionLeases(ctx, ws.Path, sessionID)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path,
		SessionID: sessionID, SessionAction: privproto.ProjectLeaseCleanup,
	})
	return err
}

func (s *Server) cleanupProjectVectorIndex(
	ctx context.Context,
	ws cursorstore.Workspace,
	sessionID string,
	config projecthooks.VectorIndexCleanupConfig,
) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.SessionDeleteTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.CleanupVectorIndex(ctx, ws.Path, sessionID, config)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path,
		SessionID: sessionID, SessionAction: privproto.ProjectVectorIndexCleanup,
		VectorIndex: config,
	})
	return err
}

func (s *Server) cleanupProjectSessionContainers(
	ctx context.Context,
	ws cursorstore.Workspace,
	sessionID string,
	config projecthooks.SessionCommandConfig,
) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.SessionDeleteTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.CleanupSessionContainers(ctx, ws.Path, sessionID, config)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path,
		SessionID: sessionID, SessionAction: privproto.ProjectOrphanReaper,
		ContainerCleanup: config,
	})
	return err
}

func (s *Server) revokeProjectSessionCredentials(
	ctx context.Context,
	ws cursorstore.Workspace,
	sessionID string,
	config projecthooks.SessionCommandConfig,
) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.SessionDeleteTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.RevokeSessionCredentials(ctx, ws.Path, sessionID, config)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path,
		SessionID: sessionID, SessionAction: privproto.ProjectCredentialRevoke,
		CredentialRevoke: config,
	})
	return err
}

func (s *Server) checkProjectSessionArtifactReferences(
	ctx context.Context,
	ws cursorstore.Workspace,
	sessionID string,
) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.SessionDeleteTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.CheckSessionArtifactReferences(ctx, ws.Path, sessionID)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path,
		SessionID: sessionID, SessionAction: privproto.ProjectReferenceIntegrity,
	})
	return err
}

func (s *Server) archiveProjectSessionData(
	ctx context.Context,
	ws cursorstore.Workspace,
	sessionID string,
	retentionDays int,
) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.SessionDeleteTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.ArchiveSessionData(ctx, ws.Path, sessionID, retentionDays)
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path,
		SessionID: sessionID, SessionAction: privproto.ProjectPreDeleteArchive,
		RetentionDays: retentionDays,
	})
	return err
}

func (s *Server) runChatDeleteHooks(ctx context.Context, chat cursorstore.Chat) ([]projecthooks.DeletionHookOutcome, error) {
	enabled := s.cursors.ProjectHooks(chat.WorkspaceID)
	if len(enabled) == 0 {
		return nil, nil
	}
	ws, err := s.cursors.GetWorkspace(chat.WorkspaceID)
	if err != nil {
		return nil, err
	}
	var outcomes []projecthooks.DeletionHookOutcome
	finish := func(definition projecthooks.Definition, outcome projecthooks.DeletionHookOutcome, hookErr error) bool {
		if hookErr != nil {
			outcome.Status = "failed"
			if definition.FailurePolicy == projecthooks.FailureBlock {
				outcome.Status = "blocked"
			} else {
				s.logger.WarnContext(ctx, "session deletion hook failed",
					"hook_id", definition.ID, "workspace_id", ws.ID, "chat_id", chat.ID, "error", hookErr)
			}
			if outcome.Reason == "" {
				outcome.Reason = sessionDeleteHookFailureReason(definition.ID, hookErr)
			}
		} else if outcome.Status == "" {
			outcome.Status = "completed"
		}
		outcomes = append(outcomes, outcome)
		return hookErr == nil || definition.FailurePolicy == projecthooks.FailureContinue
	}
	for _, hook := range projecthooks.Definitions() {
		if hook.Event != projecthooks.EventSessionDelete || !slices.Contains(enabled, hook.ID) {
			continue
		}
		if hook.ID == "deletion-audit" || hook.ID == "orphan-reaper" {
			continue
		}
		outcome := projecthooks.DeletionHookOutcome{HookID: hook.ID}
		var hookErr error
		switch hook.ID {
		case "reference-integrity":
			if !slices.Contains(enabled, "artifact-purge") {
				outcome.Status = "skipped"
				outcome.Reason = "artifact-purge-disabled"
				outcome.Effects = []projecthooks.DeletionResourceEffect{{Resource: "session-artifacts", Status: "skipped"}}
				break
			}
			hookErr = s.checkProjectSessionArtifactReferences(ctx, ws, chat.ID)
			if errors.Is(hookErr, projecthooks.ErrSessionArtifactsReferenced) {
				outcome.Reason = "cross_session_reference"
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: "session-artifacts", Status: "protected", Reason: "cross_session_reference",
				}}
			} else if hookErr == nil {
				outcome.Effects = []projecthooks.DeletionResourceEffect{{Resource: "session-artifacts", Status: "completed"}}
			} else {
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: "session-artifacts", Status: "protected", Reason: "reference_integrity_check_failed",
				}}
			}
		case "pre-delete-archive":
			retentionDays, err := s.projectArchiveRetentionDays(ws)
			if err != nil {
				hookErr = err
				break
			}
			if retentionDays == 0 {
				outcome.Status = "skipped"
				outcome.Reason = "retention_policy_disabled"
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: ".omo/webchat/archives/" + chat.ID, Status: "skipped",
				}}
				break
			}
			hookErr = s.archiveProjectSessionData(ctx, ws, chat.ID, retentionDays)
			if hookErr == nil {
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: ".omo/webchat/archives/" + chat.ID, Status: "retained", RetentionDays: &retentionDays,
				}}
			}
		case "worktree-cleanup":
			expected := filepath.Clean(filepath.Join(ws.Path, ".omo", "worktrees", chat.ID))
			if filepath.Clean(chat.CWD) != expected {
				outcome.Status = "skipped"
				outcome.Reason = "session_has_no_owned_worktree"
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: ".omo/worktrees/" + chat.ID, Status: "skipped",
				}}
				break
			}
			hookErr = s.removeProjectWorktree(ctx, ws, chat.ID)
			if hookErr == nil {
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: ".omo/worktrees/" + chat.ID, Status: "removed",
				}}
			}
		case "artifact-purge":
			retentionDays, err := s.projectArtifactRetentionDays(ws)
			if err != nil {
				hookErr = err
				break
			}
			hookErr = s.purgeProjectSessionArtifacts(ctx, ws, chat.ID, retentionDays)
			if hookErr == nil {
				status := "removed"
				reason := ""
				if retentionDays > 0 {
					status, reason = "retained", "retention_policy"
				}
				outcome.Effects = []projecthooks.DeletionResourceEffect{
					{Resource: ".omo/webchat/artifacts", Status: status, Reason: reason, RetentionDays: retentionDaysPointer(retentionDays)},
					{Resource: ".omo/webchat/exports/" + chat.ID, Status: status, Reason: reason, RetentionDays: retentionDaysPointer(retentionDays)},
				}
			}
		case "memory-prune":
			hookErr = s.pruneProjectSessionMemory(ctx, ws, chat.ID)
			if hookErr == nil {
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: "session-owned memory records", Status: "removed",
				}}
			}
		case "lease-cleanup":
			hookErr = s.cleanupProjectSessionLeases(ctx, ws, chat.ID)
			if hookErr == nil {
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: ".omo/webchat/leases", Status: "removed",
				}}
			}
		case "credential-revoke":
			config, configured, err := s.projectCredentialRevokeConfig(ws)
			if err != nil {
				hookErr = err
				break
			}
			if !configured {
				outcome.Status = "skipped"
				outcome.Reason = "temporary_credentials_not_configured"
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: "temporary credentials", Status: "skipped",
				}}
				break
			}
			hookErr = s.revokeProjectSessionCredentials(ctx, ws, chat.ID, config)
			if hookErr == nil {
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: "temporary credentials", Status: "removed",
				}}
			}
		case "vector-index-cleanup":
			config, err := s.projectVectorIndexCleanupOptions(ws)
			if err != nil {
				hookErr = err
				break
			}
			hookErr = s.cleanupProjectVectorIndex(ctx, ws, chat.ID, config)
			if hookErr == nil {
				outcome.Effects = []projecthooks.DeletionResourceEffect{{
					Resource: "configured vector index", Status: "completed",
				}}
			}
		}
		if !finish(hook, outcome, hookErr) {
			return outcomes, hookErr
		}
	}
	return outcomes, nil
}

func retentionDaysPointer(days int) *int {
	if days == 0 {
		return nil
	}
	return &days
}

func sessionDeleteHookFailureReason(hookID string, err error) string {
	if errors.Is(err, projecthooks.ErrSessionArtifactsReferenced) {
		return "cross_session_reference"
	}
	return map[string]string{
		"reference-integrity":  "reference_check_failed",
		"pre-delete-archive":   "archive_failed",
		"worktree-cleanup":     "worktree_cleanup_failed",
		"artifact-purge":       "artifact_purge_failed",
		"memory-prune":         "memory_prune_failed",
		"lease-cleanup":        "lease_cleanup_failed",
		"vector-index-cleanup": "vector_index_cleanup_failed",
		"credential-revoke":    "temporary_credential_revoke_failed",
	}[hookID]
}

func (s *Server) verifyProjectWorktree(ctx context.Context, ws cursorstore.Workspace, sessionID string) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.WorktreeTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		_, err := projecthooks.VerifyWorktree(ctx, "git", ws.Path, sessionID, false)
		return err
	}
	username, err := s.projectOwnerUsername(ws.ID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path, WorktreeID: sessionID, WorktreeAction: privproto.ProjectWorktreeVerify,
	})
	return err
}

func (s *Server) writeProjectWorktreeError(w http.ResponseWriter, r *http.Request, workspaceID string, err error) {
	switch {
	case errors.Is(err, projecthooks.ErrNotGitRepository):
		writeError(w, http.StatusConflict, "worktree-init requires a Git repository")
	case errors.Is(err, projecthooks.ErrInvalidWorktreeID):
		writeError(w, http.StatusBadRequest, "invalid worktree session id")
	case errors.Is(err, projecthooks.ErrWorktreeConflict):
		writeError(w, http.StatusConflict, "session worktree path is occupied")
	default:
		s.logger.ErrorContext(r.Context(), "project worktree initialization failed", "workspace_id", workspaceID, "error", err)
		writeError(w, http.StatusInternalServerError, "failed to initialize project worktree")
	}
}
