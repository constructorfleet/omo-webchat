package defaults

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestStoreSetGetAndDelete(t *testing.T) {
	store, err := NewStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	initial, err := store.Get()
	if err != nil {
		t.Fatal(err)
	}
	if initial.Exists || initial.Content != "" || initial.Revision != "" {
		t.Fatalf("initial default = %+v, want empty", initial)
	}

	template := "{\n  // admin default\n  \"model_profile\": \"daily\"\n}\n"
	saved, err := store.Set(template, "")
	if err != nil {
		t.Fatalf("Set: %v", err)
	}
	if !saved.Exists || saved.Content != template || saved.Revision == "" {
		t.Fatalf("saved = %+v", saved)
	}
	info, err := os.Stat(filepath.Join(store.Dir(), "default-omo-config.json"))
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && info.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %o, want 600", info.Mode().Perm())
	}

	if _, err := store.Set(template, "stale"); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale Set error = %v, want ErrConflict", err)
	}
	if _, err := store.Set("{ broken", saved.Revision); !errors.Is(err, ErrInvalid) {
		t.Fatalf("invalid JSONC error = %v, want ErrInvalid", err)
	}

	reloaded, err := NewStore(store.Dir())
	if err != nil {
		t.Fatal(err)
	}
	got, err := reloaded.Get()
	if err != nil || got.Content != template || got.Revision != saved.Revision {
		t.Fatalf("reloaded = %+v, err = %v", got, err)
	}

	if err := reloaded.Delete(saved.Revision); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	if err := reloaded.Delete(saved.Revision); !errors.Is(err, ErrConflict) {
		t.Fatalf("second Delete error = %v, want ErrConflict", err)
	}
	cleared, err := reloaded.Get()
	if err != nil || cleared.Exists || cleared.Content != "" {
		t.Fatalf("cleared = %+v, err = %v", cleared, err)
	}
}
