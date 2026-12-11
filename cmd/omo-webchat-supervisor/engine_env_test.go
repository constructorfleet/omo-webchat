package main

import (
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func Test_engineArgv_appends_configured_extensions(t *testing.T) {
	got := strings.Join(engineArgv("/usr/local/bin/omo", "/homes/u/.omo/agent/", []string{"/usr/local/lib/omo-webchat/omo-webchat-processes.js"}), " ")
	want := "/usr/local/bin/omo --mode rpc --multi-session --listen unix:///homes/u/.omo/agent/rpc/rpc.sock --extension /usr/local/lib/omo-webchat/omo-webchat-processes.js"
	if got != want {
		t.Fatalf("engineArgv = %q, want %q", got, want)
	}
}

func Test_buildEngineEnv_replaces_provider_placeholders_and_preserves_allowlisted_values(t *testing.T) {
	spec := engineEnvSpec{
		Username: "omo-u-abcdefghij",
		Home:     "/homes/omo-u-abcdefghij",
		AgentDir: "/homes/omo-u-abcdefghij/.omo/agent",
		Provided: map[string]string{"OMO_FEATURE_FLAG": "enabled"},
		ProviderKeyPlaceholders: []privproto.ProviderKeyPlaceholder{
			{Provider: privproto.ProviderAnthropic, Value: "omo-webchat-placeholder-11111111111111111111111111111111"},
		},
		Lookup: func(key string) (string, bool) {
			return "", false
		},
	}
	first := buildEngineEnv(spec)
	spec.ProviderKeyPlaceholders = []privproto.ProviderKeyPlaceholder{
		{Provider: privproto.ProviderOpenAI, Value: "omo-webchat-placeholder-22222222222222222222222222222222"},
	}
	second := buildEngineEnv(spec)

	if got, ok := environmentValue(first, "ANTHROPIC_API_KEY"); !ok || got != "omo-webchat-placeholder-11111111111111111111111111111111" {
		t.Fatalf("initial Anthropic placeholder = %q, %v", got, ok)
	}
	if got, ok := environmentValue(second, "OPENAI_API_KEY"); !ok || got != "omo-webchat-placeholder-22222222222222222222222222222222" {
		t.Fatalf("rotated OpenAI placeholder = %q, %v", got, ok)
	}
	if _, ok := environmentValue(second, "ANTHROPIC_API_KEY"); ok {
		t.Fatal("removed Anthropic provider remains in replacement environment")
	}
	if got, ok := environmentValue(second, "OMO_FEATURE_FLAG"); !ok || got != "enabled" {
		t.Fatalf("allowlisted environment = %q, %v", got, ok)
	}
}

func Test_buildEngineEnv_prefixes_home_local_bin_to_system_path(t *testing.T) {
	for _, tc := range []struct {
		name     string
		override string
		want     string
	}{
		{name: "default", want: "/homes/omo-u-abcdefghij/.local/bin:/homes/omo-u-abcdefghij/go/bin:/homes/omo-u-abcdefghij/.cargo/bin:/homes/omo-u-abcdefghij/.npm-global/bin:/homes/omo-u-abcdefghij/.local/share/pnpm:/usr/local/go/bin:" + defaultEnginePath},
		{name: "supervisor override", override: "/opt/tools:/usr/bin", want: "/homes/omo-u-abcdefghij/.local/bin:/homes/omo-u-abcdefghij/go/bin:/homes/omo-u-abcdefghij/.cargo/bin:/homes/omo-u-abcdefghij/.npm-global/bin:/homes/omo-u-abcdefghij/.local/share/pnpm:/usr/local/go/bin:/opt/tools:/usr/bin"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := buildEngineEnv(engineEnvSpec{
				Username: "omo-u-abcdefghij",
				Home:     "/homes/omo-u-abcdefghij",
				Lookup: func(key string) (string, bool) {
					if key == "PATH" && tc.override != "" {
						return tc.override, true
					}
					return "", false
				},
			})
			if path, ok := environmentValue(got, "PATH"); !ok || path != tc.want {
				t.Fatalf("PATH = %q, %v; want %q", path, ok, tc.want)
			}
		})
	}
}

func environmentValue(env []string, key string) (string, bool) {
	for _, entry := range env {
		if value, ok := strings.CutPrefix(entry, key+"="); ok {
			return value, true
		}
	}
	return "", false
}

func Test_buildEngineEnv_sets_the_runtime_dir_and_podman_socket(t *testing.T) {
	base := engineEnvSpec{Username: "omo-u-abcdefghij", Home: "/homes/omo-u-abcdefghij", Lookup: func(string) (string, bool) { return "", false }}
	if _, ok := environmentValue(buildEngineEnv(base), "XDG_RUNTIME_DIR"); ok {
		t.Fatal("XDG_RUNTIME_DIR set without a runtime dir")
	}
	withPodman := base
	withPodman.RuntimeDir, withPodman.Podman = "/run/user/20001", true
	env := buildEngineEnv(withPodman)
	if got, _ := environmentValue(env, "XDG_RUNTIME_DIR"); got != "/run/user/20001" {
		t.Fatalf("XDG_RUNTIME_DIR = %q", got)
	}
	if got, _ := environmentValue(env, "DOCKER_HOST"); got != "unix:///run/user/20001/podman/podman.sock" {
		t.Fatalf("DOCKER_HOST = %q", got)
	}
	withoutPodman := withPodman
	withoutPodman.Podman = false
	if _, ok := environmentValue(buildEngineEnv(withoutPodman), "DOCKER_HOST"); ok {
		t.Fatal("DOCKER_HOST set without podman")
	}
}
