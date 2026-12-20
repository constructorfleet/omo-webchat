package api

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

type processTreeControl interface {
	Processes(context.Context) (session.ProcessSnapshot, error)
	TerminateProcesses(context.Context, string, string) (session.ProcessTermination, error)
}

func (s *Server) runOrphanReaper(ctx context.Context, workspaceID, chatID string) *projecthooks.DeletionHookOutcome {
	if !slices.Contains(s.cursors.ProjectHooks(workspaceID), "orphan-reaper") {
		return nil
	}
	outcome := &projecthooks.DeletionHookOutcome{HookID: "orphan-reaper", Status: "completed"}
	var failures []error
	if s.manager != nil {
		if live, ok := s.manager.Get(chatID); ok {
			count, err := reapProcessTree(ctx, live)
			if err != nil {
				s.logger.WarnContext(ctx, "orphan-reaper could not terminate every chat process",
					"workspace_id", workspaceID, "chat_id", chatID, "error", err)
				failures = append(failures, err)
				outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
					Resource: "owned-process-tree", Status: "failed", Reason: "process_cleanup_failed",
				})
			} else if count > 0 {
				outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
					Resource: "owned-process-tree", Status: "removed", Count: &count,
				})
			} else {
				outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
					Resource: "owned-process-tree", Status: "skipped", Reason: "no_running_processes",
				})
			}
		} else {
			outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
				Resource: "owned-process-tree", Status: "skipped", Reason: "no_live_process_session",
			})
		}
	} else {
		outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
			Resource: "owned-process-tree", Status: "skipped", Reason: "process_manager_unavailable",
		})
	}
	ws, err := s.cursors.GetWorkspace(workspaceID)
	if err != nil {
		s.logger.WarnContext(ctx, "orphan-reaper could not load project configuration",
			"workspace_id", workspaceID, "chat_id", chatID, "error", err)
		failures = append(failures, err)
		outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
			Resource: "session containers", Status: "failed", Reason: "project_configuration_unavailable",
		})
		outcome.Status = "failed"
		return outcome
	}
	config, configured, err := s.projectOrphanReaperContainerCleanup(ws)
	if err != nil {
		s.logger.WarnContext(ctx, "orphan-reaper container cleanup configuration rejected",
			"workspace_id", workspaceID, "chat_id", chatID, "error", err)
		failures = append(failures, err)
		outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
			Resource: "session containers", Status: "failed", Reason: "container_cleanup_configuration_invalid",
		})
		outcome.Status = "failed"
		return outcome
	}
	if !configured {
		outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
			Resource: "session containers", Status: "skipped", Reason: "container_cleanup_not_configured",
		})
	} else {
		if err := s.cleanupProjectSessionContainers(ctx, ws, chatID, config); err != nil {
			s.logger.WarnContext(ctx, "orphan-reaper container cleanup failed",
				"workspace_id", workspaceID, "chat_id", chatID, "error", err)
			failures = append(failures, err)
			outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
				Resource: "session containers", Status: "failed", Reason: "container_cleanup_failed",
			})
		} else {
			outcome.Effects = append(outcome.Effects, projecthooks.DeletionResourceEffect{
				Resource: "session containers", Status: "removed",
			})
		}
	}
	if len(failures) > 0 {
		outcome.Status = "failed"
	}
	return outcome
}

func reapProcessTree(ctx context.Context, control processTreeControl) (int, error) {
	snapshot, err := control.Processes(ctx)
	if err != nil {
		return 0, fmt.Errorf("list session-owned processes: %w", err)
	}
	var failures []error
	terminated := 0
	for _, owner := range snapshot.Owners {
		if err := ctx.Err(); err != nil {
			failures = append(failures, err)
			break
		}
		running := false
		for _, process := range owner.Processes {
			if process.Status == "running" {
				running = true
				break
			}
		}
		if !running {
			continue
		}
		result, err := control.TerminateProcesses(ctx, owner.SessionID, "")
		if err != nil {
			failures = append(failures, fmt.Errorf("terminate processes owned by %s: %w", owner.SessionID, err))
			continue
		}
		if result.SessionID != owner.SessionID {
			failures = append(failures, fmt.Errorf("process termination owner mismatch: got %s, want %s", result.SessionID, owner.SessionID))
			continue
		}
		for _, process := range result.Results {
			if process.OK {
				terminated++
			} else if process.Error != "not_running" {
				failures = append(failures, fmt.Errorf("terminate process %s owned by %s: %s", process.ID, owner.SessionID, process.Error))
			}
		}
	}
	return terminated, errors.Join(failures...)
}
