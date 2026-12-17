//go:build linux

package workspaceruntime

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestRuntimeGenerationLock_survivesArtifactRootRemoval(t *testing.T) {
	// Given
	root := t.TempDir()
	stateRoot := filepath.Join(root, "state")
	artifactRoot := filepath.Join(root, "generations", "generation-one")
	if err := os.MkdirAll(stateRoot, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(artifactRoot, 0o700); err != nil {
		t.Fatal(err)
	}
	record := Record{Profile: Profile{
		Generation:    "generation-one",
		TaskStateRoot: stateRoot,
		ArtifactRoot:  artifactRoot,
	}}

	unlock, err := lockGeneration(record, "operation-one")
	if err != nil {
		t.Fatal(err)
	}
	lockPath := filepath.Join(stateRoot, generationLockName(record))
	if info, err := os.Stat(lockPath); err != nil || info.Mode().Perm() != 0o600 {
		t.Fatalf("generation lock = %v, %v", info, err)
	}

	// When
	if err := os.RemoveAll(artifactRoot); err != nil {
		t.Fatal(err)
	}
	if _, err := lockGeneration(record, "operation-two"); !errors.Is(err, ErrRetained) {
		t.Fatalf("second lock while held = %v", err)
	}
	if err := unlock(); err != nil {
		t.Fatal(err)
	}

	nextUnlock, err := lockGeneration(record, "operation-two")
	if err != nil {
		t.Fatalf("lock after release and artifact removal: %v", err)
	}
	if err := nextUnlock(); err != nil {
		t.Fatal(err)
	}

	// Then
	if info, err := os.Lstat(lockPath); err != nil || !info.Mode().IsRegular() {
		t.Fatalf("stable generation lock disappeared: %v, %v", info, err)
	}
}
