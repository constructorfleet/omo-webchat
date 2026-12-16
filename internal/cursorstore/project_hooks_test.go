package cursorstore

import (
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
