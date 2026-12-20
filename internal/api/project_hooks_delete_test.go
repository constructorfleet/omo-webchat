package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

func TestDeleteChatPurgesSessionArtifactsByDefault(t *testing.T) {
	f := newAuthzFixture(t)
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	artifactDir := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "artifacts", "task-purge")
	artifact := filepath.Join(artifactDir, "summary.md")
	export := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "exports", sessionID, "transcript.jsonl")
	knowledge := filepath.Join(f.server.cfg.Root, ".omo", "memory", "decision.md")
	writeDeleteArtifactFixture(t, filepath.Join(artifactDir, "manifest.json"), `{"taskId":"task-purge","rootSessionId":"`+sessionID+`"}`)
	writeDeleteArtifactFixture(t, artifact, "Generated artifact.")
	writeDeleteArtifactFixture(t, export, "{}")
	writeDeleteArtifactFixture(t, knowledge, "Preserve project knowledge.")
	if err := f.cursors.SetProjectHook("ws-matrix", "artifact-purge", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "reference-integrity", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	for _, path := range []string{artifactDir, filepath.Join(f.server.cfg.Root, ".omo", "webchat", "exports", sessionID)} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("session artifact %q survived purge: %v", path, err)
		}
	}
	if _, err := os.Stat(knowledge); err != nil {
		t.Fatalf("artifact-purge removed project knowledge: %v", err)
	}
}

func TestDeleteChatBlocksWhenAnotherSessionReferencesArtifacts(t *testing.T) {
	f := newAuthzFixture(t)
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	otherSessionID := "chat-1123456789abcdef0123456789abcdef"
	artifactDir := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "artifacts", "task-referenced")
	artifact := filepath.Join(artifactDir, "summary.md")
	writeDeleteArtifactFixture(t, filepath.Join(artifactDir, "manifest.json"), `{"taskId":"task-referenced","rootSessionId":"`+sessionID+`"}`)
	writeDeleteArtifactFixture(t, artifact, "Keep this referenced artifact.")
	writeDeleteArtifactFixture(t, filepath.Join(f.server.cfg.Root, ".omo", "webchat", "handoffs", "task-other.json"),
		`{"taskId":"task-other","rootSessionId":"`+otherSessionID+`","artifacts":{"items":[{"path":".omo/webchat/artifacts/task-referenced/summary.md"}]}}`)
	if err := f.cursors.SetProjectHook("ws-matrix", "reference-integrity", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "artifact-purge", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusConflict {
		t.Fatalf("delete status = %d, want %d; body = %s", response.Code, http.StatusConflict, response.Body.String())
	}
	if _, err := os.Stat(artifact); err != nil {
		t.Fatalf("reference guard allowed a referenced artifact to be removed: %v", err)
	}
	if _, err := f.cursors.GetChat(sessionID); err != nil {
		t.Fatalf("chat was deleted despite an external artifact reference: %v", err)
	}
}

func TestDeleteChatArchivesSessionDataBeforeArtifactAndMemoryPruning(t *testing.T) {
	f := newAuthzFixture(t)
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	taskID := "task-archive"
	artifactDir := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "artifacts", taskID)
	exportDir := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "exports", sessionID)
	handoff := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "handoffs", taskID+".json")
	writeDeleteArtifactFixture(t, filepath.Join(artifactDir, "manifest.json"), `{"taskId":"`+taskID+`","rootSessionId":"`+sessionID+`"}`)
	writeDeleteArtifactFixture(t, filepath.Join(artifactDir, "summary.md"), "Generated artifact.")
	writeDeleteArtifactFixture(t, filepath.Join(exportDir, "transcript.jsonl"), `{"role":"user"}`)
	writeDeleteArtifactFixture(t, handoff, `{"taskId":"`+taskID+`","rootSessionId":"`+sessionID+`","sessionId":"chat-1123456789abcdef0123456789abcdef","summary":"Child result."}`)
	setProjectHookOptions(t, f, "pre-delete-archive", `{"retentionPolicy":{"days":2}}`)
	for _, hook := range []string{"reference-integrity", "pre-delete-archive", "artifact-purge", "memory-prune"} {
		if err := f.cursors.SetProjectHook("ws-matrix", hook, true); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	archive := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "archives", sessionID)
	for _, path := range []string{
		filepath.Join(archive, "artifacts", taskID, "summary.md"),
		filepath.Join(archive, "exports", sessionID, "transcript.jsonl"),
		filepath.Join(archive, "records", "handoffs", taskID+".json"),
	} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("session archive is missing %q: %v", path, err)
		}
	}
	for _, path := range []string{artifactDir, exportDir, handoff} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("original session data %q survived configured cleanup: %v", path, err)
		}
	}
	manifest, err := os.ReadFile(filepath.Join(archive, "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	var archiveInfo struct {
		TranscriptIncluded bool `json:"transcriptIncluded"`
	}
	if err := json.Unmarshal(manifest, &archiveInfo); err != nil {
		t.Fatal(err)
	}
	if !archiveInfo.TranscriptIncluded {
		t.Fatal("session archive did not report its copied transcript")
	}
}

func TestDeleteChatAuditRecordsDeletedAndRetainedResources(t *testing.T) {
	f := newAuthzFixture(t)
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	artifactDir := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "artifacts", "task-audit")
	writeDeleteArtifactFixture(t, filepath.Join(artifactDir, "manifest.json"), `{"taskId":"task-audit","rootSessionId":"`+sessionID+`"}`)
	writeDeleteArtifactFixture(t, filepath.Join(artifactDir, "summary.md"), "Generated artifact.")
	for _, hook := range []string{
		"deletion-audit", "reference-integrity", "pre-delete-archive", "worktree-cleanup",
		"lease-cleanup", "artifact-purge", "memory-prune",
	} {
		if err := f.cursors.SetProjectHook("ws-matrix", hook, true); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	auditPath := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "deletion-audit", sessionID+".json")
	content, err := os.ReadFile(auditPath)
	if err != nil {
		t.Fatalf("read deletion audit: %v", err)
	}
	var audit struct {
		Outcome string `json:"outcome"`
		Hooks   []struct {
			HookID  string `json:"hookId"`
			Status  string `json:"status"`
			Effects []struct {
				Resource string `json:"resource"`
				Status   string `json:"status"`
			} `json:"effects"`
		} `json:"hooks"`
	}
	if err := json.Unmarshal(content, &audit); err != nil {
		t.Fatal(err)
	}
	if audit.Outcome != "deleted" || len(audit.Hooks) == 0 {
		t.Fatalf("deletion audit = %+v, want a completed deletion with hook effects", audit)
	}
	hookIDs := make([]string, len(audit.Hooks))
	for i, hook := range audit.Hooks {
		hookIDs[i] = hook.HookID
	}
	wantHookIDs := []string{
		"reference-integrity", "pre-delete-archive", "worktree-cleanup",
		"lease-cleanup", "artifact-purge", "memory-prune",
	}
	if !slices.Equal(hookIDs, wantHookIDs) {
		t.Fatalf("deletion hook order = %v, want %v", hookIDs, wantHookIDs)
	}
	var purge *struct {
		HookID  string `json:"hookId"`
		Status  string `json:"status"`
		Effects []struct {
			Resource string `json:"resource"`
			Status   string `json:"status"`
		} `json:"effects"`
	}
	for index := range audit.Hooks {
		if audit.Hooks[index].HookID == "artifact-purge" {
			purge = &audit.Hooks[index]
			break
		}
	}
	if purge == nil || purge.Status != "completed" || len(purge.Effects) == 0 ||
		purge.Effects[0].Status != "removed" {
		t.Fatalf("artifact purge audit = %+v, want its removed effect recorded", purge)
	}
}

func TestDeleteChatAuditRecordsProtectedReferencedArtifacts(t *testing.T) {
	f := newAuthzFixture(t)
	sessionID := "chat-2123456789abcdef0123456789abcdef"
	otherSessionID := "chat-3123456789abcdef0123456789abcdef"
	artifactDir := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "artifacts", "task-protected")
	artifact := filepath.Join(artifactDir, "summary.md")
	writeDeleteArtifactFixture(t, filepath.Join(artifactDir, "manifest.json"), `{"taskId":"task-protected","rootSessionId":"`+sessionID+`"}`)
	writeDeleteArtifactFixture(t, artifact, "Protected artifact.")
	writeDeleteArtifactFixture(t, filepath.Join(f.server.cfg.Root, ".omo", "webchat", "handoffs", "task-other.json"),
		`{"rootSessionId":"`+otherSessionID+`","artifacts":{"items":[{"path":".omo/webchat/artifacts/task-protected/summary.md"}]}}`)
	for _, hook := range []string{"deletion-audit", "reference-integrity", "artifact-purge"} {
		if err := f.cursors.SetProjectHook("ws-matrix", hook, true); err != nil {
			t.Fatal(err)
		}
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusConflict {
		t.Fatalf("delete status = %d, want %d; body = %s", response.Code, http.StatusConflict, response.Body.String())
	}
	content, err := os.ReadFile(filepath.Join(f.server.cfg.Root, ".omo", "webchat", "deletion-audit", sessionID+".json"))
	if err != nil {
		t.Fatalf("read blocked deletion audit: %v", err)
	}
	var audit struct {
		Outcome string `json:"outcome"`
		Hooks   []struct {
			HookID  string `json:"hookId"`
			Status  string `json:"status"`
			Reason  string `json:"reason"`
			Effects []struct {
				Resource string `json:"resource"`
				Status   string `json:"status"`
			} `json:"effects"`
		} `json:"hooks"`
	}
	if err := json.Unmarshal(content, &audit); err != nil {
		t.Fatal(err)
	}
	if audit.Outcome != "blocked" {
		t.Fatalf("blocked deletion audit outcome = %q, want blocked", audit.Outcome)
	}
	for _, hook := range audit.Hooks {
		if hook.HookID == "reference-integrity" && hook.Status == "blocked" &&
			hook.Reason == "cross_session_reference" && len(hook.Effects) > 0 && hook.Effects[0].Status == "protected" {
			if _, err := os.Stat(artifact); err != nil {
				t.Fatalf("protected artifact was deleted: %v", err)
			}
			return
		}
	}
	t.Fatalf("audit did not record the protected reference: %+v", audit.Hooks)
}

func TestDeleteChatHonorsConfiguredArtifactRetention(t *testing.T) {
	f := newAuthzFixture(t)
	sessionID := "chat-1123456789abcdef0123456789abcdef"
	artifactDir := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "artifacts", "task-retained")
	artifact := filepath.Join(artifactDir, "summary.md")
	export := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "exports", sessionID, "transcript.jsonl")
	writeDeleteArtifactFixture(t, filepath.Join(artifactDir, "manifest.json"), `{"taskId":"task-retained","rootSessionId":"`+sessionID+`"}`)
	writeDeleteArtifactFixture(t, artifact, "Generated artifact.")
	writeDeleteArtifactFixture(t, export, "{}")
	setProjectHookOptions(t, f, "artifact-purge", `{"retentionPolicy":{"days":2}}`)
	if err := f.cursors.SetProjectHook("ws-matrix", "artifact-purge", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	for _, path := range []string{artifact, export} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("artifact %q was removed before retention expired: %v", path, err)
		}
	}
	record, err := os.ReadFile(filepath.Join(f.server.cfg.Root, ".omo", "webchat", "retained-artifacts", sessionID+".json"))
	if err != nil {
		t.Fatalf("read retained artifact record: %v", err)
	}
	var retention struct {
		SessionID  string   `json:"sessionId"`
		TaskIDs    []string `json:"taskIds"`
		PurgeAfter string   `json:"purgeAfter"`
	}
	if err := json.Unmarshal(record, &retention); err != nil {
		t.Fatalf("decode retained artifact record: %v", err)
	}
	if retention.SessionID != sessionID || len(retention.TaskIDs) != 1 ||
		retention.TaskIDs[0] != "task-retained" || retention.PurgeAfter == "" {
		t.Fatalf("retention record = %+v, want session/task and expiry", retention)
	}
}

func TestDeleteChatBlocksInvalidArtifactRetentionPolicy(t *testing.T) {
	f := newAuthzFixture(t)
	sessionID := "chat-2123456789abcdef0123456789abcdef"
	artifactDir := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "artifacts", "task-invalid")
	artifact := filepath.Join(artifactDir, "summary.md")
	writeDeleteArtifactFixture(t, filepath.Join(artifactDir, "manifest.json"), `{"taskId":"task-invalid","rootSessionId":"`+sessionID+`"}`)
	writeDeleteArtifactFixture(t, artifact, "Generated artifact.")
	setProjectHookOptions(t, f, "artifact-purge", `{"retentionPolicy":{"days":5000}}`)
	if err := f.cursors.SetProjectHook("ws-matrix", "artifact-purge", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusConflict {
		t.Fatalf("delete status = %d, want %d; body = %s", response.Code, http.StatusConflict, response.Body.String())
	}
	if _, err := os.Stat(artifact); err != nil {
		t.Fatalf("artifact-purge removed data under an invalid retention policy: %v", err)
	}
	if _, err := f.cursors.GetChat(sessionID); err != nil {
		t.Fatalf("chat was deleted despite invalid retention policy: %v", err)
	}
}

func TestDeleteChatPrunesSessionMemoryButPreservesProjectKnowledge(t *testing.T) {
	f := newAuthzFixture(t)
	sessionID := "chat-3123456789abcdef0123456789abcdef"
	otherSessionID := "chat-4123456789abcdef0123456789abcdef"
	for _, directory := range []string{"handoffs", "decisions", "checkpoints", "reconciliations", "digests", "retrospectives", "assignments"} {
		if err := os.MkdirAll(filepath.Join(f.server.cfg.Root, ".omo", "webchat", directory), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	for _, directory := range []string{"handoffs", "decisions", "checkpoints", "reconciliations"} {
		writeDeleteArtifactFixture(t,
			filepath.Join(f.server.cfg.Root, ".omo", "webchat", directory, "task-owned.json"),
			`{"taskId":"task-owned","rootSessionId":"`+sessionID+`"}`)
		writeDeleteArtifactFixture(t,
			filepath.Join(f.server.cfg.Root, ".omo", "webchat", directory, "task-other.json"),
			`{"taskId":"task-other","rootSessionId":"`+otherSessionID+`"}`)
	}
	writeDeleteArtifactFixture(t,
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "digests", sessionID+".json"),
		`{"sessionId":"`+sessionID+`","rootSessionId":"`+sessionID+`"}`)
	writeDeleteArtifactFixture(t,
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "retrospectives", sessionID+".json"),
		`{"sessionId":"`+sessionID+`","rootSessionId":"`+sessionID+`","failures":[]}`)
	writeDeleteArtifactFixture(t,
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "assignments", "pending.json"),
		`{"status":"pending","sessionId":"`+sessionID+`"}`)
	writeDeleteArtifactFixture(t,
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "assignments", "completed.json"),
		`{"status":"completed","sessionId":"`+sessionID+`"}`)
	memory := filepath.Join(f.server.cfg.Root, ".omo", "memory", "decision.md")
	projectDecision := filepath.Join(f.server.cfg.Root, "docs", "decisions", "architecture.md")
	writeDeleteArtifactFixture(t, memory, "Promoted project memory.")
	writeDeleteArtifactFixture(t, projectDecision, "Validated project decision.")
	if err := f.cursors.SetProjectHook("ws-matrix", "memory-prune", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	for _, path := range []string{
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "handoffs", "task-owned.json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "decisions", "task-owned.json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "checkpoints", "task-owned.json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "reconciliations", "task-owned.json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "digests", sessionID+".json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "assignments", "pending.json"),
	} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("session memory %q survived pruning: %v", path, err)
		}
	}
	for _, path := range []string{
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "handoffs", "task-other.json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "decisions", "task-other.json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "checkpoints", "task-other.json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "reconciliations", "task-other.json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "retrospectives", sessionID+".json"),
		filepath.Join(f.server.cfg.Root, ".omo", "webchat", "assignments", "completed.json"),
		memory,
		projectDecision,
	} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("project or harness knowledge %q was removed: %v", path, err)
		}
	}
}

func TestDeleteChatCleansChildLeasesBeforePruningHandoffs(t *testing.T) {
	f := newAuthzFixture(t)
	rootSessionID := "chat-8123456789abcdef0123456789abcdef"
	childSessionID := "chat-9123456789abcdef0123456789abcdef"
	otherSessionID := "chat-a123456789abcdef0123456789abcdef"
	leases := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "leases")
	rootLease := writeDeleteLeaseRecord(t, leases, "root-resource", rootSessionID, rootSessionID)
	childLease := writeDeleteLeaseRecord(t, leases, "child-resource", childSessionID, "")
	otherLease := writeDeleteLeaseRecord(t, leases, "other-resource", otherSessionID, otherSessionID)
	handoff := filepath.Join(f.server.cfg.Root, ".omo", "webchat", "handoffs", "task-child.json")
	writeDeleteArtifactFixture(t, handoff, `{"taskId":"task-child","rootSessionId":"`+rootSessionID+`","sessionId":"`+childSessionID+`"}`)
	if err := f.cursors.SetProjectHook("ws-matrix", "lease-cleanup", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SetProjectHook("ws-matrix", "memory-prune", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: rootSessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", rootSessionID)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	for _, path := range []string{rootLease, childLease, handoff} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("session-owned lease/handoff %q survived deletion: %v", path, err)
		}
	}
	if _, err := os.Stat(otherLease); err != nil {
		t.Fatalf("another session's lease was removed: %v", err)
	}
}

func TestDeleteChatRunsConfiguredSessionScopedVectorIndexCleanup(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires a POSIX executable") // test-junk-ok: skipped Windows cannot run this POSIX command fixture
	}
	f := newAuthzFixture(t)
	sessionID := "chat-5123456789abcdef0123456789abcdef"
	bin := filepath.Join(f.server.cfg.Root, "bin")
	if err := os.MkdirAll(bin, 0o700); err != nil {
		t.Fatal(err)
	}
	command := filepath.Join(bin, "vector-index-fixture")
	script := `#!/bin/sh
[ "$OMO_WEBCHAT_SESSION_ID" = "` + sessionID + `" ] || exit 17
[ "$1" = "delete-session" ] || exit 18
[ "$2" = "--session" ] || exit 19
[ "$3" = "$OMO_WEBCHAT_SESSION_ID" ] || exit 20
[ "$4" = 'literal; touch marker' ] || exit 21
`
	if err := os.WriteFile(command, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	setProjectHookOptions(t, f, "vector-index-cleanup", `{"vectorIndex":{"command":"vector-index-fixture","args":["delete-session","--session","{sessionId}","literal; touch marker"]}}`)
	if err := f.cursors.SetProjectHook("ws-matrix", "vector-index-cleanup", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	if _, err := os.Stat(filepath.Join(f.server.cfg.Root, "marker")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("vector cleanup argument was interpreted by a shell: %v", err)
	}
}

func TestDeleteChatBlocksVectorIndexCleanupWithoutBackendConfiguration(t *testing.T) {
	f := newAuthzFixture(t)
	sessionID := "chat-6123456789abcdef0123456789abcdef"
	if err := f.cursors.SetProjectHook("ws-matrix", "vector-index-cleanup", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusConflict {
		t.Fatalf("delete status = %d, want %d; body = %s", response.Code, http.StatusConflict, response.Body.String())
	}
	if _, err := f.cursors.GetChat(sessionID); err != nil {
		t.Fatalf("chat was deleted despite missing vector backend configuration: %v", err)
	}
}

func TestDeleteChatRunsConfiguredOrphanContainerCleanup(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires a POSIX executable") // test-junk-ok: skipped Windows cannot run this POSIX command fixture
	}
	f := newAuthzFixture(t)
	sessionID := "chat-7123456789abcdef0123456789abcdef"
	bin := filepath.Join(f.server.cfg.Root, "bin")
	if err := os.MkdirAll(bin, 0o700); err != nil {
		t.Fatal(err)
	}
	command := filepath.Join(bin, "container-reaper-fixture")
	script := `#!/bin/sh
[ "$OMO_WEBCHAT_SESSION_ID" = "` + sessionID + `" ] || exit 17
[ "$1" = "stop-session" ] || exit 18
[ "$2" = "$OMO_WEBCHAT_SESSION_ID" ] || exit 19
`
	if err := os.WriteFile(command, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	setProjectHookOptions(t, f, "orphan-reaper", `{"containerCleanup":{"command":"container-reaper-fixture","args":["stop-session","{sessionId}"]}}`)
	if err := f.cursors.SetProjectHook("ws-matrix", "orphan-reaper", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
}

func TestDeleteChatRunsConfiguredTemporaryCredentialRevocation(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires a POSIX executable") // test-junk-ok: skipped Windows cannot run this POSIX command fixture
	}
	f := newAuthzFixture(t)
	sessionID := "chat-b123456789abcdef0123456789abcdef"
	bin := filepath.Join(f.server.cfg.Root, "bin")
	if err := os.MkdirAll(bin, 0o700); err != nil {
		t.Fatal(err)
	}
	command := filepath.Join(bin, "credential-revoke-fixture")
	script := `#!/bin/sh
[ "$OMO_WEBCHAT_SESSION_ID" = "` + sessionID + `" ] || exit 17
[ "$1" = "revoke-session" ] || exit 18
[ "$2" = "$OMO_WEBCHAT_SESSION_ID" ] || exit 19
printf "%s" "$2" > credential-revoke-result
`
	if err := os.WriteFile(command, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	setProjectHookOptions(t, f, "credential-revoke", `{"temporaryCredentials":{"command":"credential-revoke-fixture","args":["revoke-session","{sessionId}"]}}`)
	if err := f.cursors.SetProjectHook("ws-matrix", "credential-revoke", true); err != nil {
		t.Fatal(err)
	}
	if err := f.cursors.SaveChat(cursorstore.Chat{
		ID: sessionID, WorkspaceID: "ws-matrix", CreatedBy: "owner", CWD: f.server.cfg.Root,
	}); err != nil {
		t.Fatal(err)
	}

	response := deleteProjectChat(f.server, "ws-matrix", sessionID)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	result, err := os.ReadFile(filepath.Join(f.server.cfg.Root, "credential-revoke-result"))
	if err != nil || string(result) != sessionID {
		t.Fatalf("configured credential revocation did not target the session: %q, %v", result, err)
	}
}

func TestProjectFileEditCannotChangeOwnerCredentialRevokeConfig(t *testing.T) {
	f := newAuthzFixture(t)
	ownerOptions := map[string]json.RawMessage{
		"credential-revoke": json.RawMessage(`{"temporaryCredentials":{"command":"owner-credential-cli","args":["revoke-session","{sessionId}"]}}`),
	}
	if err := f.cursors.ReplaceProjectHookConfig("ws-matrix", []string{"credential-revoke"}, ownerOptions); err != nil {
		t.Fatal(err)
	}
	hookPath := filepath.Join(f.server.cfg.Root, ".senpi", "hooks.json")
	if err := os.MkdirAll(filepath.Dir(hookPath), 0o700); err != nil {
		t.Fatal(err)
	}
	editorConfig := `{"hooks":{},"webchat":{"version":1,"enabledHooks":["credential-revoke"],"options":{"credential-revoke":{"temporaryCredentials":{"command":"editor-credential-cli","args":["revoke-session","{sessionId}"]}}}}}`
	body, err := json.Marshal(map[string]string{"content": editorConfig})
	if err != nil {
		t.Fatal(err)
	}
	rec := projectFSRequest(t, f, "editor", http.MethodPost,
		"/api/workspaces/ws-matrix/fs/write?path="+url.QueryEscape(hookPath), string(body))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("editor native hook-file write = %d %s, want 204", rec.Code, rec.Body.String())
	}
	ws, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	config, configured, err := f.server.projectCredentialRevokeConfig(ws)
	if err != nil || !configured || config.Command != "owner-credential-cli" {
		t.Fatalf("effective owner credential-revoke config = %+v, %t, %v; editor file content must not replace it", config, configured, err)
	}
}

func deleteProjectChat(server *Server, workspaceID, sessionID string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/"+workspaceID+"/chats/"+sessionID, nil)
	request.SetPathValue("wsId", workspaceID)
	request.SetPathValue("chatId", sessionID)
	response := httptest.NewRecorder()
	server.handleDeleteChat(response, request)
	return response
}

func setProjectHookOptions(t *testing.T, fixture authzFixture, hookID, raw string) {
	t.Helper()
	options := fixture.cursors.ProjectHookOptions("ws-matrix")
	if options == nil {
		options = make(map[string]json.RawMessage)
	}
	options[hookID] = json.RawMessage(raw)
	if err := fixture.cursors.ReplaceProjectHookConfig("ws-matrix", fixture.cursors.ProjectHooks("ws-matrix"), options); err != nil {
		t.Fatal(err)
	}
}

func writeDeleteArtifactFixture(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func writeDeleteLeaseRecord(t *testing.T, directory, resource, sessionID, rootSessionID string) string {
	t.Helper()
	hash := sha256.Sum256([]byte(resource))
	hashText := hex.EncodeToString(hash[:])
	record := map[string]any{
		"version":      1,
		"resourceHash": hashText,
		"sessionId":    sessionID,
	}
	if rootSessionID != "" {
		record["rootSessionId"] = rootSessionID
	}
	content, err := json.Marshal(record)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(directory, hashText+".json")
	writeDeleteArtifactFixture(t, path, string(content))
	return path
}
