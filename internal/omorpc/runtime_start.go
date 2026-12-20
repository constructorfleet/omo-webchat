package omorpc

import (
	"context"
	"errors"
	"os"
	"path/filepath"
)

// spawnApprovedDaemon executes the verified bundled supervisor directly. The
// product launcher imports a serial JS inventory before any command dispatch;
// repeating that inventory there costs more than the entire readiness budget.
// This path replaces it with the complete Go seal check, never a skip flag or
// cached stamp. The sealed distribution and its launcher remain unchanged.
func spawnApprovedDaemon(ctx context.Context, cfg EnsureConfig) (*EnsuredDaemon, error) {
	contract := cfg.RuntimeContract
	if cfg.ChildCommand != "" || cfg.ArgsTemplate != nil {
		return nil, &ErrRuntimeContract{Reason: "custom_launch_not_approved", Path: cfg.BinaryPath}
	}
	if err := contract.verify(ctx); err != nil {
		return nil, err
	}
	profile, _, err := launcherNativeContextFromRoot(contract.root)
	if err != nil {
		return nil, err
	}
	native := filepath.Join(contract.root, "node_modules", "@code-yeongyu", "senpi", "dist", "bundle", "cli.js")
	adapter, err := writeNativeChildWrapper(cfg, native, profile, EnsureClientCapabilities(cfg.Env))
	if err != nil {
		return nil, err
	}
	cfg.BinaryPath = native
	cfg.ChildCommand = adapter
	cfg.ChildArgs = append(cfg.ChildArgs, "--session-runtime", "in-process")
	cfg.Extensions = append([]string{filepath.Join(contract.root, "plugin")}, cfg.Extensions...)
	cfg.Env = setEnv(cfg.Env, "SENPI_BRAND", profile)
	cfg.Env = setEnv(cfg.Env, "OMO_NATIVE", "1")
	cfg.Env = setEnv(cfg.Env, "OMO_BIN", filepath.Join(contract.root, "bin", "omo.js"))
	command, args, err := supervisorCommand(cfg)
	if err != nil {
		return nil, errors.Join(err, os.Remove(adapter))
	}
	result, err, _ := spawnDaemonAttempt(ctx, cfg, command, args, cfg.Env, "approved-bundle", false)
	if err != nil {
		return nil, errors.Join(err, os.Remove(adapter))
	}
	if result.Owned {
		result.childWrapper = adapter
	} else if err := os.Remove(adapter); err != nil {
		return nil, errors.Join(err, result.Close())
	}
	return result, nil
}
