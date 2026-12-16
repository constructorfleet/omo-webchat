package omorpc

import (
	"context"
	"path/filepath"
	"slices"
)

// ApprovedEngineLaunch is a fully verified direct host invocation. The
// privileged supervisor's already-credential-dropped helper uses it instead
// of executing a launcher that repeats the serial JavaScript inventory.
type ApprovedEngineLaunch struct {
	Argv []string
	Env  []string
}

func PrepareApprovedEngine(ctx context.Context, argv, env []string) (ApprovedEngineLaunch, error) {
	if len(argv) == 0 {
		return ApprovedEngineLaunch{}, &ErrRuntimeContract{Reason: "launcher_unavailable"}
	}
	contract, err := LoadApprovedRuntime(argv[0])
	if err != nil {
		return ApprovedEngineLaunch{}, err
	}
	if err := contract.verify(ctx); err != nil {
		return ApprovedEngineLaunch{}, err
	}
	profile, _, err := launcherNativeContextFromRoot(contract.root)
	if err != nil {
		return ApprovedEngineLaunch{}, err
	}
	native := filepath.Join(contract.root, "node_modules", "@code-yeongyu", "senpi", "dist", "bundle", "cli.js")
	args := append([]string{native}, argv[1:]...)
	args = append(args, "--session-runtime", "in-process", "--extension", filepath.Join(contract.root, "plugin"))
	launchEnv := EnsureClientCapabilities(slices.Clone(env))
	launchEnv = setEnv(launchEnv, "SENPI_BRAND", profile)
	launchEnv = setEnv(launchEnv, "OMO_NATIVE", "1")
	launchEnv = setEnv(launchEnv, "OMO_BIN", filepath.Join(contract.root, "bin", "omo.js"))
	return ApprovedEngineLaunch{Argv: args, Env: launchEnv}, nil
}
