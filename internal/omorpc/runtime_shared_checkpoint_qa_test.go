//go:build runtimeqa && linux

package omorpc

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestRuntimeSharedCheckpointQA(t *testing.T) {
	engine, evidence := os.Getenv("OMORPC_RUNTIME_QA_ENGINE"), os.Getenv("OMORPC_RUNTIME_QA_EVIDENCE")
	if engine == "" || evidence == "" {
		t.Fatal("contained sealed-engine checkpoint QA environment required")
	}
	root := qaRuntimeRoot(t)
	workspace := filepath.Join(root, "project")
	if err := os.MkdirAll(workspace, 0o700); err != nil {
		t.Fatal(err)
	}
	command := filepath.Join(engine, "bin", "omo.js")
	contract, err := LoadApprovedRuntime(command)
	if err != nil {
		t.Fatal(err)
	}
	checkpoint := SharedCheckpoint{ChatID: "shared-chat", Revision: 1, Messages: []SharedCheckpointMessage{
		{Actor: "alice", Role: "user", Text: "inspect the shared image", Media: []SharedCheckpointMedia{{Data: "aW1hZ2U=", MimeType: "image/png"}}},
		{Actor: "alice", Role: "assistant", Text: "The image is in the shared conversation."},
		{Actor: "alice", Role: "tool", Text: "read [private path]"},
	}}
	type actorResult struct {
		data    ImportSharedCheckpointData
		profile *workspaceruntime.Profile
		session string
	}
	actors := map[string]actorResult{}
	for _, actor := range []string{"alice", "bob"} {
		if !t.Run(actor, func(t *testing.T) {
			socket := qaBareRuntime(t, engine, root, "shared-checkpoint-"+actor)
			client, err := DialWithConfig(t.Context(), socket, Config{RuntimeContract: contract, NoReconnect: true})
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = client.Close() })
			info := client.ProtocolInfo()
			if info == nil || !contains(info.Capabilities, "shared_checkpoint_v1") || !contains(info.Capabilities, "workspace_runtime_v1") {
				t.Fatalf("sealed engine capabilities = %+v", info)
			}
			chatRoot := filepath.Join(workspace, ".omo", "webchat-runtime", "v1", actor, "shared-chat")
			artifactRoot := filepath.Join(chatRoot, "generations", "g1")
			taskStateRoot := filepath.Join(chatRoot, "state")
			durableSessionDir := filepath.Join(root, "a", "sessions", "webchat-private", actor, "shared-chat")
			paths := []string{artifactRoot, taskStateRoot, durableSessionDir}
			for _, name := range []string{"tmp", "evidence", "scripts", "worktrees"} {
				paths = append(paths, filepath.Join(artifactRoot, name))
			}
			for _, path := range paths {
				if err := os.MkdirAll(path, 0o700); err != nil {
					t.Fatal(err)
				}
			}
			profile := &workspaceruntime.Profile{
				Version: 1, WorkspaceID: "workspace", WorkspaceRoot: workspace, ChatID: "shared-chat",
				Generation: "g1", ArtifactRoot: artifactRoot, TaskStateRoot: taskStateRoot,
				DurableSessionDir: durableSessionDir, Mode: "shared",
			}
			sessionID := actor + "-native-session"
			sessionFile := filepath.Join(durableSessionDir, "shared-"+actor+".jsonl")
			first, err := client.ImportSharedCheckpoint(t.Context(), profile, sessionFile, sessionID, true, checkpoint)
			if err != nil {
				t.Fatal(err)
			}
			replay, err := client.ImportSharedCheckpoint(t.Context(), profile, sessionFile, sessionID, true, checkpoint)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(first, replay) {
				t.Fatalf("acknowledgment-loss replay changed mapping: first=%+v replay=%+v", first, replay)
			}
			fileInfo, err := os.Stat(sessionFile)
			if err != nil || fileInfo.Mode().Perm() != 0o600 {
				t.Fatalf("native history mode = %v %v", fileInfo, err)
			}
			opened, err := client.Call(t.Context(), OpenSession{CWD: workspace, SessionPath: sessionFile, WorkspaceRuntime: profile})
			if err != nil {
				t.Fatal(err)
			}
			var openedData OpenSessionData
			if err := json.Unmarshal(opened.Data, &openedData); err != nil {
				t.Fatal(err)
			}
			entries, err := client.Call(t.Context(), GetEntries{SessionID: openedData.SessionID})
			if err != nil {
				t.Fatal(err)
			}
			for _, marker := range [][]byte{
				[]byte("webchat_shared_checkpoint_v1"), []byte("inspect the shared image"),
				[]byte("read [private path]"), []byte("aW1hZ2U="),
			} {
				if !bytes.Contains(entries.Data, marker) {
					t.Fatalf("native entries lack checkpoint marker %q: %s", marker, entries.Data)
				}
			}
			before, err := os.ReadFile(sessionFile)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := client.ImportSharedCheckpoint(t.Context(), profile, sessionFile, sessionID, false, checkpoint); err == nil {
				t.Fatal("live native writer did not block checkpoint import")
			}
			afterConflict, err := os.ReadFile(sessionFile)
			if err != nil || !bytes.Equal(before, afterConflict) {
				t.Fatalf("live-writer refusal changed native transcript: %v", err)
			}
			if _, err := client.Call(t.Context(), CloseSession{SessionID: openedData.SessionID}); err != nil {
				t.Fatal(err)
			}
			replayAfterClose, err := client.ImportSharedCheckpoint(t.Context(), profile, sessionFile, sessionID, false, checkpoint)
			if err != nil || !reflect.DeepEqual(first, replayAfterClose) {
				t.Fatalf("post-close replay = %+v, %v", replayAfterClose, err)
			}
			actors[actor] = actorResult{data: first, profile: profile, session: sessionFile}
			receipt, err := json.MarshalIndent(map[string]any{
				"actor": actor, "engineArtifactId": contract.identity.ArtifactID, "sessionFile": sessionFile,
				"durableSessionId": first.DurableSessionID, "entryId": first.EntryID, "hash": first.Hash,
				"revision": first.Revision, "mode": fileInfo.Mode().Perm(),
			}, "", "  ")
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(evidence, "shared-checkpoint-"+actor+".json"), append(receipt, '\n'), 0o600); err != nil {
				t.Fatal(err)
			}
		}) {
			return
		}
	}
	alice, bob := actors["alice"], actors["bob"]
	if alice.session == bob.session || alice.data.DurableSessionID == bob.data.DurableSessionID ||
		alice.profile.DurableSessionDir == bob.profile.DurableSessionDir {
		t.Fatalf("actors shared native history identity: alice=%+v bob=%+v", alice, bob)
	}
}

func contains(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}
