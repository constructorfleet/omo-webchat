//go:build runtimeqa

package api

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
)

// This explicit fixture isolates profile integration from the separately
// recorded cold-launch blockers. It is never used by production Run.
func (q *primaryQA) prestart() {
	engine := os.Getenv("WORKSPACE_RUNTIME_ENGINE_DIR")
	raw, err := os.ReadFile(filepath.Join(engine, "package.json"))
	if err != nil {
		q.t.Fatal(err)
	}
	var manifest struct {
		Version string `json:"version"`
	}
	if err := json.Unmarshal(raw, &manifest); err != nil {
		q.t.Fatal(err)
	}
	brand, err := json.Marshal(map[string]any{"name": "OmO", "command": "omo", "displayVersion": manifest.Version, "configDir": ".omo", "flatLayout": false, "envPrefix": "OMO", "userAgent": "omo", "originator": "omo", "update": map[string]string{"packageName": "omo-ai", "distTag": "latest", "command": "npm i -g omo-ai@" + manifest.Version, "changelogUrl": "https://github.com/code-yeongyu/oh-my-openagent/releases"}})
	if err != nil {
		q.t.Fatal(err)
	}
	quote := func(text string) string { return "'" + strings.ReplaceAll(text, "'", "'\\''") + "'" }
	child := filepath.Join(q.root, "bundled-child.sh")
	qaPut(q.t, child, "#!/bin/sh\nexport SENPI_BRAND="+quote(string(brand))+"\nexec "+quote(filepath.Join(engine, "node_modules", "@code-yeongyu", "senpi", "dist", "bundle", "cli.js"))+" \"$@\" 3>&3\n")
	if err := os.Chmod(child, 0o700); err != nil {
		q.t.Fatal(err)
	}
	daemon, err := omorpc.EnsureDaemon(q.t.Context(), omorpc.EnsureConfig{BinaryPath: os.Getenv("CHAT_PI_BINARY"), ChildCommand: child, Extensions: []string{filepath.Join(engine, "plugin")}, AgentDir: q.agent, WorkingDir: q.cfg.Root, StateDir: q.cfg.StateDir, Env: os.Environ(), ReadyTimeout: 90 * time.Second})
	if err != nil {
		q.diagnostics()
		q.t.Fatalf("independent prestarted engine: %v", err)
	}
	q.prestarted = daemon
	q.wire = append(q.wire, map[string]any{"fixture": "prestarted-sealed-engine", "readyTimeoutSeconds": 90, "productionColdStartupVerified": false, "explicitBundledChild": true, "brand": json.RawMessage(brand)})
}
