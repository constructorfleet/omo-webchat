//go:build linux

package api

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestIntegrationRuntimeResumePreservesConversationIdentity(t *testing.T) {
	// Given
	server, store, workspace := newChatCreateTestServer(t)
	agentDir := t.TempDir()
	t.Setenv("OMO_CODING_AGENT_DIR", agentDir)
	withWorkspaceRuntime()(server)
	chat := cursorstore.Chat{
		ID: "chat-runtime-resume", WorkspaceID: workspace.ID, CWD: workspace.Path,
		Mode: cursorstore.ChatModeIsolated, CreatedBy: "local",
		DurableSessionID: "durable-runtime-resume",
	}
	resolvedAgentDir, err := server.agentDirForChat(chat)
	if err != nil {
		t.Fatal(err)
	}
	sessionDir := filepath.Join(resolvedAgentDir, "sessions", "webchat-private", "local", chat.ID)
	chat.SessionFile = filepath.Join(sessionDir, "history.jsonl")
	if err := store.SaveChat(chat); err != nil {
		t.Fatal(err)
	}
	firstProfile, err := server.runtimeForOpen(t.Context(), chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	first, err := server.runtimes.Lookup(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	history := []byte("{\"role\":\"user\",\"content\":\"keep this conversation\"}\n")
	if err := os.WriteFile(chat.SessionFile, history, 0o600); err != nil {
		t.Fatal(err)
	}
	goal := filepath.Join(first.Profile.TaskStateRoot, "goal.json")
	if err := os.WriteFile(goal, []byte(`{"status":"active"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	items, err := server.runtimes.Retained(t.Context(), "local", func(string) bool { return false })
	if err != nil || len(items) != 1 || !items[0].Eligible {
		t.Fatalf("clean generation preview = %+v, %v", items, err)
	}
	registryDir := server.runtimes.RegistryDir()

	// When
	if err := server.runtimes.Cleanup(t.Context(), chat.ID, "local", items[0].Revision); err != nil {
		t.Fatal(err)
	}
	server.runtimes = workspaceruntime.New(registryDir, workspaceruntime.LocalBackend{}, workspaceruntime.WithClock(func() time.Time {
		return time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC)
	}))
	secondProfile, err := server.runtimeForOpen(t.Context(), chat.ID)
	if err != nil {
		t.Fatal(err)
	}

	// Then
	updated, err := store.GetChat(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	second, err := server.runtimes.Lookup(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	if firstProfile.Generation == secondProfile.Generation || firstProfile.CWD() == secondProfile.CWD() {
		t.Fatalf("runtime generation was not replaced: %+v -> %+v", firstProfile, secondProfile)
	}
	if firstProfile.DurableSessionDir != secondProfile.DurableSessionDir || updated.ID != chat.ID ||
		updated.DurableSessionID != chat.DurableSessionID || updated.SessionFile != chat.SessionFile ||
		updated.CWD != second.CWD() {
		t.Fatalf("conversation identity changed: chat=%+v first=%+v second=%+v", updated, firstProfile, secondProfile)
	}
	if data, err := os.ReadFile(chat.SessionFile); err != nil || string(data) != string(history) {
		t.Fatalf("durable history = %q, %v", data, err)
	}
	if data, err := os.ReadFile(filepath.Join(second.Profile.TaskStateRoot, "goal.json")); err != nil || string(data) != `{"status":"active"}` {
		t.Fatalf("stable task state = %q, %v", data, err)
	}
	if _, err := os.Lstat(first.Profile.ArtifactRoot); !os.IsNotExist(err) {
		t.Fatalf("disposed generation remains: %v", err)
	}
}
