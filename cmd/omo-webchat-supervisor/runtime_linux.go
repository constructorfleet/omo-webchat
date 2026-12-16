//go:build linux

package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

func (s *Server) provisionRuntime(ctx context.Context, a privproto.ProvisionRuntimeArgs) (any, error) {
	s.runtimeMu.Lock()
	defer s.runtimeMu.Unlock()
	return s.provisionRuntimeLocked(ctx, a)
}

func (s *Server) provisionRuntimeLocked(ctx context.Context, a privproto.ProvisionRuntimeArgs) (any, error) {
	if a.Username != "" {
		acct, err := s.managedAccount(a.Username)
		if err != nil {
			return nil, err
		}
		if acct.UID != a.UID || acct.GID != a.GID {
			return nil, reject("runtime account generation mismatch")
		}
	}
	ledger, err := s.runtimeLedger(ctx)
	if err != nil {
		return nil, err
	}
	defer ledger.Close()
	p := runtimeProvisioner{s: s, ledger: ledger}
	result := privproto.ProvisionRuntimeResult{}
	if a.Username != "" {
		result.OwnerKey = fmt.Sprintf("%s-%d", a.Username, a.UID)
	}
	if a.Path != "" {
		if err := p.project(ctx, a, &result); err != nil {
			return nil, err
		}
	}
	if a.Username != "" {
		if err := p.history(ctx, a, &result); err != nil {
			return nil, err
		}
	}
	return result, nil
}

func (p runtimeProvisioner) project(ctx context.Context, a privproto.ProvisionRuntimeArgs, result *privproto.ProvisionRuntimeResult) error {
	rootFD, err := openTrustedDir(p.s.cfg.RootDir)
	if err != nil {
		return err
	}
	root := fileFromFD(rootFD, p.s.cfg.RootDir)
	defer root.Close()
	p.staging = root
	protected, err := p.s.protectedRuntimeInodes(ctx)
	if err != nil {
		return err
	}
	project, err := p.openPublicDirectory(root.Name(), a.Path, protected)
	if err != nil {
		return err
	}
	defer project.Close()
	omo, err := openRuntimeParent(project, ".omo")
	if err != nil {
		return err
	}
	defer omo.Close()
	base, err := p.tree(ctx, omo, runtimeDirectory{Path: filepath.Join(omo.Name(), "webchat-runtime", "v1"), UID: os.Geteuid(), GID: os.Getegid(), Mode: 0o711})
	if err != nil {
		return err
	}
	defer base.Close()
	if a.ChatID != "" {
		chatPath := filepath.Join(base.Name(), result.OwnerKey, a.ChatID)
		result.StateRoot = filepath.Join(chatPath, "state")
		result.ArtifactRoot = filepath.Join(chatPath, "generations", a.Generation)
		for _, path := range []string{result.StateRoot, filepath.Join(result.ArtifactRoot, "repo.git"), filepath.Join(result.ArtifactRoot, "worktrees"), filepath.Join(result.ArtifactRoot, "tmp"), filepath.Join(result.ArtifactRoot, "evidence"), filepath.Join(result.ArtifactRoot, "scripts")} {
			dir, err := p.tree(ctx, base, runtimeDirectory{Path: path, UID: a.UID, GID: a.GID, Mode: 0o700})
			if err != nil {
				return err
			}
			if err := dir.Close(); err != nil {
				return err
			}
		}
	}
	return p.excludeRuntime(ctx, project)
}

func (p runtimeProvisioner) history(ctx context.Context, a privproto.ProvisionRuntimeArgs, result *privproto.ProvisionRuntimeResult) error {
	homesFD, err := openTrustedDir(p.s.cfg.HomesDir)
	if err != nil {
		return err
	}
	homes := fileFromFD(homesFD, p.s.cfg.HomesDir)
	defer homes.Close()
	p.staging = homes
	homeRel := filepath.Join(a.Username, ".omo", "agent", "sessions")
	fd, err := openBeneath(homesFD, homeRel, unix.O_RDONLY|unix.O_DIRECTORY)
	if err != nil {
		return err
	}
	sessions := fileFromFD(fd, filepath.Join(p.s.cfg.HomesDir, homeRel))
	defer sessions.Close()
	path := filepath.Join(sessions.Name(), "webchat-private", result.OwnerKey)
	if a.ChatID != "" {
		path = filepath.Join(path, a.ChatID)
		result.SessionDir = path
	}
	dir, err := p.tree(ctx, sessions, runtimeDirectory{Path: path, UID: a.UID, GID: a.GID, Mode: 0o700})
	if err != nil {
		return err
	}
	return dir.Close()
}
