package main

import (
	"path"
	"slices"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// engineEnvSpec is everything an engine environment is built from; provided
// keys were already validated at the protocol boundary (OMO_*/SENPI_* only).
type engineEnvSpec struct {
	Username                string
	Home                    string
	AgentDir                string
	Provided                map[string]string
	ProviderKeyPlaceholders []privproto.ProviderKeyPlaceholder
	Passthrough             []string
	Lookup                  func(string) (string, bool)
	// RuntimeDir is the engine's XDG_RUNTIME_DIR, or "" when unavailable.
	RuntimeDir string
	// Podman points Docker clients at the socket the podman-socket helper starts.
	Podman bool
}

const defaultEnginePath = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

// buildEngineEnv returns the complete engine environment: the fixed
// allowlist, the agent dir, configured proxy passthrough, and provided keys.
// Nothing else from the supervisor's environment (TH_* included) leaks in.
func buildEngineEnv(spec engineEnvSpec) []string {
	env := map[string]string{
		"HOME": spec.Home, "USER": spec.Username, "LOGNAME": spec.Username, "SHELL": "/bin/bash",
		"PATH": defaultEnginePath, "LANG": "C.UTF-8", "OMO_CODING_AGENT_DIR": spec.AgentDir,
		"TMPDIR": path.Join(spec.Home, ".tmp"),
		"GOPATH": path.Join(spec.Home, "go"), "GOMODCACHE": path.Join(spec.Home, "go", "pkg", "mod"),
		"GOCACHE":    path.Join(spec.Home, ".cache", "go-build"),
		"CARGO_HOME": path.Join(spec.Home, ".cargo"), "RUSTUP_HOME": "/usr/local/rustup",
		"PLAYWRIGHT_BROWSERS_PATH": "/usr/local/share/ms-playwright",
		"NPM_CONFIG_PREFIX":        path.Join(spec.Home, ".npm-global"),
		"NPM_CONFIG_CACHE":         path.Join(spec.Home, ".npm"),
		"PNPM_HOME":                path.Join(spec.Home, ".local", "share", "pnpm"),
		"NODE_PATH":                "/usr/local/lib/node_modules",
		"PYTHONUSERBASE":           path.Join(spec.Home, ".local"),
		"PIP_CACHE_DIR":            path.Join(spec.Home, ".cache", "pip"),
		"UV_CACHE_DIR":             path.Join(spec.Home, ".cache", "uv"),
	}
	for _, key := range []string{"LANG", "PATH", "TZ"} {
		if value, ok := spec.Lookup(key); ok && value != "" {
			env[key] = value
		}
	}
	env["PATH"] = strings.Join([]string{
		path.Join(spec.Home, ".local", "bin"),
		path.Join(spec.Home, "go", "bin"),
		path.Join(spec.Home, ".cargo", "bin"),
		path.Join(spec.Home, ".npm-global", "bin"),
		path.Join(spec.Home, ".local", "share", "pnpm"),
		"/usr/local/go/bin",
		env["PATH"],
	}, ":")
	if spec.RuntimeDir != "" {
		env["XDG_RUNTIME_DIR"] = spec.RuntimeDir
		if spec.Podman {
			env["DOCKER_HOST"] = "unix://" + path.Join(spec.RuntimeDir, "podman", "podman.sock")
		}
	}
	for _, key := range spec.Passthrough {
		if value, ok := spec.Lookup(key); ok {
			env[key] = value
		}
	}
	for key, value := range spec.Provided {
		env[key] = value
	}
	for _, placeholder := range spec.ProviderKeyPlaceholders {
		if name, ok := placeholder.Provider.KeyEnvironmentName(); ok {
			env[name] = placeholder.Value
		}
	}
	out := make([]string, 0, len(env))
	for key, value := range env {
		out = append(out, key+"="+value)
	}
	slices.Sort(out)
	return out
}

// engineArgv is the fixed omo invocation; nothing in it comes from a request
// beyond the validated agent dir. Extensions come from the root-owned config.
func engineArgv(omoBinary, agentDir string, extensions []string) []string {
	argv := []string{omoBinary, "--mode", "rpc", "--multi-session", "--listen", "unix://" + strings.TrimSuffix(agentDir, "/") + "/rpc/rpc.sock"}
	for _, extension := range extensions {
		argv = append(argv, "--extension", extension)
	}
	return argv
}
