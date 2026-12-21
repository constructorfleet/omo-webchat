//go:build linux

package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestRunProjectReferenceIntegrityAsBlocksExternalArtifactReferences(t *testing.T) {
	requireRoot(t)
	fx := newFixture(t)
	fx.makeHome(t, alice)
	project := filepath.Join(fx.root, "app")
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	otherSessionID := "chat-1123456789abcdef0123456789abcdef"
	artifact := filepath.Join(project, ".omo", "webchat", "artifacts", "task-owned", "summary.md")
	writeFileFixture(t, filepath.Join(project, ".omo", "webchat", "artifacts", "task-owned", "manifest.json"),
		`{"taskId":"task-owned","rootSessionId":"`+sessionID+`"}`)
	writeFileFixture(t, artifact, "Keep this referenced artifact.")
	writeFileFixture(t, filepath.Join(project, ".omo", "webchat", "handoffs", "task-other.json"),
		`{"taskId":"task-other","rootSessionId":"`+otherSessionID+`","artifacts":{"items":[{"path":".omo/webchat/artifacts/task-owned/summary.md"}]}}`)
	if err := filepath.Walk(project, func(path string, _ os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		return os.Chown(path, testUIDs[alice], testUIDs[alice])
	}); err != nil {
		t.Fatal(err)
	}

	_, rpcErr := fx.call(t, privproto.OpRunProjectHooksAs, privproto.RunProjectHooksAsArgs{
		Username: alice, Path: project,
		SessionID: sessionID, SessionAction: privproto.ProjectReferenceIntegrity,
	})
	if rpcErr == nil {
		t.Fatal("reference-integrity allowed removal of an artifact used by another session")
	}
	if _, err := os.Stat(artifact); err != nil {
		t.Fatalf("reference guard changed artifact data: %v", err)
	}
}
