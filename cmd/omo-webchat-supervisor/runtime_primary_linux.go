//go:build linux

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
	"golang.org/x/sys/unix"
)

// runtimeGit never executes Git as root. It admits a fixed operation on a
// registered account/generation, then delegates to the existing UID worker.
func (s *Server) runtimeGit(ctx context.Context, a privproto.RuntimeGitArgs) (any, error) {
	s.runtimeMu.Lock()
	defer s.runtimeMu.Unlock()
	account, err := s.managedAccount(a.Username)
	if err != nil {
		return nil, err
	}
	if account.UID != a.UID || account.GID != a.GID {
		return nil, reject("runtime account generation mismatch")
	}
	if _, ok := beneath(s.cfg.RootDir, a.Path); !ok || privproto.PrivatePath(a.Path) {
		return nil, reject("runtime source outside public root")
	}
	if a.Action == privproto.RuntimeGitCreate || a.Action == privproto.RuntimeGitReuse {
		if _, err := s.provisionRuntimeLocked(ctx, a.ProvisionRuntimeArgs); err != nil {
			return nil, err
		}
	}
	r := runtimeGitRecord(s.cfg.HomesDir, a)
	// Recheck the supervisor ledger under the same ACL/common-directory lock.
	// Inspection must not provision missing roots or adopt replacements.
	ledger, err := s.runtimeLedger(ctx)
	if err != nil {
		return nil, err
	}
	defer ledger.Close()
	p := runtimeProvisioner{s: s, ledger: ledger}
	rootFD, err := openTrustedDir(s.cfg.RootDir)
	if err != nil {
		return nil, err
	}
	defer unix.Close(rootFD)
	homesFD, err := openTrustedDir(s.cfg.HomesDir)
	if err != nil {
		return nil, err
	}
	defer unix.Close(homesFD)
	for _, path := range runtimeGitPaths(r, a) {
		anchor := rootFD
		rel, ok := beneath(s.cfg.RootDir, path)
		if !ok {
			anchor = homesFD
			rel, ok = beneath(s.cfg.HomesDir, path)
		}
		if !ok {
			return nil, reject("runtime path outside configured roots")
		}
		fd, err := openBeneath(anchor, rel, unix.O_RDONLY|unix.O_DIRECTORY)
		if err != nil {
			return nil, err
		}
		file := fileFromFD(fd, path)
		var stat unix.Stat_t
		statErr := unix.Fstat(fd, &stat)
		if statErr == nil && (int(stat.Uid) != a.UID || int(stat.Gid) != a.GID || stat.Mode&0o7777 != 0o700) {
			statErr = reject("runtime owner/mode changed")
		}
		if statErr == nil {
			statErr = p.record(runtimeDirectory{Path: path, UID: a.UID, GID: a.GID, Mode: 0o700, Device: stat.Dev, Inode: stat.Ino}, false)
		}
		if statErr == nil {
			statErr = s.checkPrivateDirectoryACL(ctx, file, 0o700)
		}
		file.Close()
		if statErr != nil {
			return nil, statErr
		}
	}
	result, err := s.runWorker(ctx, a.Username, workerRequest{Op: privproto.OpRuntimeGit, RuntimeGit: &a}, nil)
	if err != nil {
		return nil, err
	}
	switch a.Action {
	case privproto.RuntimeGitDestroy:
		if err := p.unregisterTree(r.Profile.ArtifactRoot, a.UID, a.GID); err != nil {
			return nil, err
		}
		return a.Identity, nil
	case privproto.RuntimeGitRetire:
		state, err := runtimeGitStateResult(result)
		if err != nil {
			return nil, err
		}
		for _, path := range []string{
			filepath.Join(r.Profile.ArtifactRoot, "repo.git"),
			filepath.Join(r.Profile.ArtifactRoot, "worktrees"),
			filepath.Join(r.Profile.ArtifactRoot, "tmp"),
		} {
			if err := p.unregisterTree(path, a.UID, a.GID); err != nil {
				return nil, err
			}
		}
		if !state.Evidence {
			if err := p.unregisterTree(filepath.Join(r.Profile.ArtifactRoot, "evidence"), a.UID, a.GID); err != nil {
				return nil, err
			}
		}
		if !state.Scripts {
			if err := p.unregisterTree(filepath.Join(r.Profile.ArtifactRoot, "scripts"), a.UID, a.GID); err != nil {
				return nil, err
			}
		}
		if !state.Evidence && !state.Scripts {
			if err := p.unregisterTree(r.Profile.ArtifactRoot, a.UID, a.GID); err != nil {
				return nil, err
			}
		}
	case privproto.RuntimeGitExpire:
		if err := p.unregisterTree(r.Profile.ArtifactRoot, a.UID, a.GID); err != nil {
			return nil, err
		}
	}
	return result, nil
}

func runtimeGitPaths(r workspaceruntime.Record, a privproto.RuntimeGitArgs) []string {
	paths := []string{
		filepath.Dir(filepath.Dir(r.Profile.TaskStateRoot)),
		filepath.Dir(r.Profile.TaskStateRoot),
		r.Profile.TaskStateRoot,
		filepath.Dir(r.Profile.ArtifactRoot),
		filepath.Dir(r.Profile.DurableSessionDir),
		r.Profile.DurableSessionDir,
	}
	switch a.Action {
	case privproto.RuntimeGitCreate, privproto.RuntimeGitReuse, privproto.RuntimeGitInspect,
		privproto.RuntimeGitObserve, privproto.RuntimeGitRetire, privproto.RuntimeGitDestroy:
		paths = append(paths,
			r.Profile.ArtifactRoot,
			filepath.Join(r.Profile.ArtifactRoot, "repo.git"),
			filepath.Join(r.Profile.ArtifactRoot, "worktrees"),
			filepath.Join(r.Profile.ArtifactRoot, "tmp"),
			filepath.Join(r.Profile.ArtifactRoot, "evidence"),
			filepath.Join(r.Profile.ArtifactRoot, "scripts"),
		)
	case privproto.RuntimeGitRetired, privproto.RuntimeGitExpire:
		if a.State != nil && (a.State.Evidence || a.State.Scripts) {
			paths = append(paths, r.Profile.ArtifactRoot)
			if a.State.Evidence {
				paths = append(paths, filepath.Join(r.Profile.ArtifactRoot, "evidence"))
			}
			if a.State.Scripts {
				paths = append(paths, filepath.Join(r.Profile.ArtifactRoot, "scripts"))
			}
		}
	}
	return paths
}

func runtimeGitStateResult(result any) (privproto.RuntimeGitState, error) {
	raw, ok := result.(json.RawMessage)
	if !ok {
		return privproto.RuntimeGitState{}, reject("runtime lifecycle worker returned an invalid result")
	}
	var state privproto.RuntimeGitState
	if err := json.Unmarshal(raw, &state); err != nil {
		return privproto.RuntimeGitState{}, fmt.Errorf("decode runtime lifecycle result: %w", err)
	}
	return state, nil
}

func runtimeGitRecord(homes string, a privproto.RuntimeGitArgs) workspaceruntime.Record {
	owner := fmt.Sprintf("%s-%d", a.Username, a.UID)
	chat := filepath.Join(a.Path, ".omo", "webchat-runtime", "v1", owner, a.ChatID)
	agent := filepath.Join(homes, a.Username, ".omo", "agent")
	return workspaceruntime.Record{Owner: a.Username, OwnerKey: owner, AgentDir: agent, Backend: "git-worktree-v1", Status: workspaceruntime.Ready, Identity: a.Identity, Reuse: a.Reuse, Profile: workspaceruntime.Profile{
		Version: 1, WorkspaceID: a.WorkspaceID, WorkspaceRoot: a.Path, ChatID: a.ChatID, Generation: a.Generation, Mode: "isolated",
		ArtifactRoot: filepath.Join(chat, "generations", a.Generation), TaskStateRoot: filepath.Join(chat, "state"), DurableSessionDir: filepath.Join(agent, "sessions", "webchat-private", owner, a.ChatID),
	}}
}

func runRuntimeGitWorker(req workerRequest) (any, error) {
	if req.RuntimeGit == nil {
		return nil, reject("runtime Git identity required")
	}
	a := *req.RuntimeGit
	if err := a.Validate(); err != nil {
		return nil, err
	}
	record := runtimeGitRecord(req.HomesDir, a)
	switch a.Action {
	case privproto.RuntimeGitCreate:
		return workspaceruntime.Seed(context.Background(), record)
	case privproto.RuntimeGitReuse:
		if err := workspaceruntime.ValidateReuse(record); err != nil {
			return nil, err
		}
		return workspaceruntime.Seed(context.Background(), record)
	case privproto.RuntimeGitInspect:
		return workspaceruntime.Inspect(context.Background(), record)
	case privproto.RuntimeGitDestroy:
		return nil, workspaceruntime.Destroy(context.Background(), record)
	case privproto.RuntimeGitObserve, privproto.RuntimeGitRetire, privproto.RuntimeGitRetired, privproto.RuntimeGitExpire:
		var state privproto.RuntimeGitState
		if a.State != nil {
			state = *a.State
		}
		return workspaceruntime.Lifecycle(context.Background(), record, a.Action, state)
	default:
		return nil, reject("unsupported runtime Git operation")
	}
}
