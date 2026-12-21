package cursorstore

import (
	"bytes"
	"encoding/json"
	"path/filepath"
	"slices"
	"testing"
)

func TestProjectHooksPersistAndCascade(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	store := mustOpen(t, path)
	if err := store.SaveWorkspace(testWorkspace("ws")); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"a", "b", "b"} {
		if err := store.SetProjectHook("ws", id, true); err != nil {
			t.Fatal(err)
		}
	}
	store = mustOpen(t, path)
	if got := store.ProjectHooks("ws"); !slices.Equal(got, []string{"a", "b"}) {
		t.Fatalf("reopened hooks: %v", got)
	}
	store.ProjectHooks("ws")[0] = "changed"
	if err := store.SetProjectHook("ws", "a", false); err != nil {
		t.Fatal(err)
	}
	if got := mustOpen(t, path).ProjectHooks("ws"); !slices.Equal(got, []string{"b"}) {
		t.Fatalf("after disable: %v", got)
	}
	if err := store.DeleteWorkspace("ws"); err != nil {
		t.Fatal(err)
	}
	if got := mustOpen(t, path).ProjectHooks("ws"); len(got) != 0 {
		t.Fatalf("after delete: %v", got)
	}
}

func TestReplaceProjectHooksReplacesAndPersistsSelection(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	store := mustOpen(t, path)
	if err := store.SaveWorkspace(testWorkspace("ws")); err != nil {
		t.Fatal(err)
	}
	if err := store.SetProjectHook("ws", "legacy", true); err != nil {
		t.Fatal(err)
	}

	want := []string{"second", "first"}
	if err := store.ReplaceProjectHooks("ws", want); err != nil {
		t.Fatal(err)
	}
	store = mustOpen(t, path)
	if got := store.ProjectHooks("ws"); !slices.Equal(got, want) {
		t.Fatalf("persisted replacement: got %v, want %v", got, want)
	}
	if err := store.ReplaceProjectHooks("ws", []string{}); err != nil {
		t.Fatal(err)
	}
	if got := mustOpen(t, path).ProjectHooks("ws"); len(got) != 0 {
		t.Fatalf("persisted empty replacement: %v", got)
	}
}

func TestReplaceProjectHookConfigPersistsPrivateOptionsAndCascades(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	store := mustOpen(t, path)
	if err := store.SaveWorkspace(testWorkspace("ws")); err != nil {
		t.Fatal(err)
	}
	options := map[string]json.RawMessage{
		"vector-index-cleanup": json.RawMessage(`{"vectorIndex":{"command":"vector-index-cli","args":["delete-session","{sessionId}"]}}`),
	}
	if err := store.ReplaceProjectHookConfig("ws", []string{"vector-index-cleanup"}, options); err != nil {
		t.Fatal(err)
	}
	options["vector-index-cleanup"][0] = 'x'

	store = mustOpen(t, path)
	if got := store.ProjectHooks("ws"); !slices.Equal(got, []string{"vector-index-cleanup"}) {
		t.Fatalf("persisted hooks: %v", got)
	}
	got := store.ProjectHookOptions("ws")
	if compactProjectHookOption(t, got["vector-index-cleanup"]) != `{"vectorIndex":{"command":"vector-index-cli","args":["delete-session","{sessionId}"]}}` {
		t.Fatalf("persisted hook options: %s", got["vector-index-cleanup"])
	}
	got["vector-index-cleanup"][0] = 'x'
	if reopened := mustOpen(t, path).ProjectHookOptions("ws"); compactProjectHookOption(t, reopened["vector-index-cleanup"]) != `{"vectorIndex":{"command":"vector-index-cli","args":["delete-session","{sessionId}"]}}` {
		t.Fatalf("returned option mutated stored data: %s", reopened["vector-index-cleanup"])
	}
	if err := store.DeleteWorkspace("ws"); err != nil {
		t.Fatal(err)
	}
	if options := mustOpen(t, path).ProjectHookOptions("ws"); len(options) != 0 {
		t.Fatalf("options after workspace delete: %v", options)
	}
}

func compactProjectHookOption(t *testing.T, raw json.RawMessage) string {
	t.Helper()
	var compact bytes.Buffer
	if err := json.Compact(&compact, raw); err != nil {
		t.Fatal(err)
	}
	return compact.String()
}
