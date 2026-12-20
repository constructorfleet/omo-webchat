//go:build linux

package main

import (
	"context"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func (s *Server) runProjectHooksAs(ctx context.Context, a privproto.RunProjectHooksAsArgs) (any, error) {
	rel, ok := beneath(s.cfg.RootDir, a.Path)
	if !ok {
		return nil, reject("project hooks outside project root")
	}
	timeout := projecthooks.Timeout
	if a.WorktreeAction != "" {
		timeout = projecthooks.WorktreeTimeout
	} else if a.SessionAction != "" {
		timeout = projecthooks.SessionDeleteTimeout
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	return s.runWorker(ctx, a.Username, workerRequest{
		Op: privproto.OpRunProjectHooksAs, GitPath: s.tools.git, RootDir: s.cfg.RootDir, Dst: rel, Hooks: a.Hooks,
		WorktreeID: a.WorktreeID, WorktreeAction: string(a.WorktreeAction),
		SessionID: a.SessionID, SessionAction: string(a.SessionAction), RetentionDays: a.RetentionDays, VectorIndex: a.VectorIndex,
		ContainerCleanup: a.ContainerCleanup, CredentialRevoke: a.CredentialRevoke,
		DeletionAudit: a.DeletionAudit,
	}, nil)
}

func validProjectHookWorkerResult(root string, req workerRequest, result projecthooks.Result) bool {
	if req.SessionAction != "" {
		return result.WorktreePath == "" && !result.WorktreeCreated &&
			len(result.Messages) == 0 && len(result.Failed) == 0
	}
	switch privproto.ProjectWorktreeAction(req.WorktreeAction) {
	case privproto.ProjectWorktreeCreate, privproto.ProjectWorktreeVerify:
		expected := filepath.Join(root, req.Dst, ".omo", "worktrees", req.WorktreeID)
		return filepath.Clean(result.WorktreePath) == filepath.Clean(expected) &&
			(req.WorktreeAction != string(privproto.ProjectWorktreeVerify) || !result.WorktreeCreated)
	case privproto.ProjectWorktreeRemove:
		return result.WorktreePath == "" && !result.WorktreeCreated
	case "":
		return result.WorktreePath == "" && !result.WorktreeCreated
	default:
		return false
	}
}
