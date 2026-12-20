//go:build linux

package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func TestRunProjectVectorIndexCleanupAs_executesForTheDroppedOwner(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	home := fx.makeHome(t, alice)
	project := filepath.Join(fx.root, "app")
	if err := os.MkdirAll(project, 0o700); err != nil {
		t.Fatal(err)
	}
	bin := filepath.Join(home, ".local", "bin")
	if err := os.MkdirAll(bin, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, dir := range []string{filepath.Join(home, ".local"), bin} {
		if err := os.Chown(dir, testUIDs[alice], testUIDs[alice]); err != nil {
			t.Fatal(err)
		}
	}
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	command := filepath.Join(bin, "vector-index-fixture")
	script := `#!/bin/sh
[ "$OMO_WEBCHAT_SESSION_ID" = "` + sessionID + `" ] || exit 17
[ "$1" = "delete-session" ] || exit 18
[ "$2" = "$OMO_WEBCHAT_SESSION_ID" ] || exit 19
[ "$OMO_WEBCHAT_PROJECT_ROOT" = "` + project + `" ] || exit 20
printf "%s" "$2" > vector-index-cleanup-result
`
	if err := os.WriteFile(command, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Chown(command, testUIDs[alice], testUIDs[alice]); err != nil {
		t.Fatal(err)
	}
	if err := filepath.Walk(project, func(path string, _ os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		return os.Chown(path, testUIDs[alice], testUIDs[alice])
	}); err != nil {
		t.Fatal(err)
	}
	raw := fx.ok(t, privproto.OpRunProjectHooksAs, privproto.RunProjectHooksAsArgs{
		Username:      alice,
		Path:          project,
		SessionID:     sessionID,
		SessionAction: privproto.ProjectVectorIndexCleanup,
		VectorIndex: projecthooks.VectorIndexCleanupConfig{
			Command: "vector-index-fixture",
			Args:    []string{"delete-session", "{sessionId}"},
		},
	})
	var result projecthooks.Result
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	if result.WorktreePath != "" || result.WorktreeCreated || len(result.Messages) != 0 || len(result.Failed) != 0 {
		t.Fatalf("vector-index cleanup result = %+v, want an empty successful result", result)
	}
	output, err := os.ReadFile(filepath.Join(project, "vector-index-cleanup-result"))
	if err != nil || string(output) != sessionID {
		t.Fatalf("owner vector-index cleanup output = %q, %v", output, err)
	}
}
