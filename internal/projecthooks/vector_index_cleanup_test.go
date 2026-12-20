package projecthooks

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestCleanupVectorIndexRunsConfiguredSessionScopedCommandWithoutShell(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires a POSIX executable")
	}
	root := t.TempDir()
	bin := filepath.Join(root, "bin")
	if err := os.MkdirAll(bin, 0o700); err != nil {
		t.Fatal(err)
	}
	command := filepath.Join(bin, "vector-index-fixture")
	script := `#!/bin/sh
[ "$OMO_WEBCHAT_SESSION_ID" = "chat-0123456789abcdef0123456789abcdef" ] || exit 17
[ "$1" = "--session" ] || exit 18
[ "$2" = "$OMO_WEBCHAT_SESSION_ID" ] || exit 19
[ "$3" = 'literal; touch marker' ] || exit 20
`
	if err := os.WriteFile(command, []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	sessionID := "chat-0123456789abcdef0123456789abcdef"
	config := VectorIndexCleanupConfig{
		Command: "vector-index-fixture",
		Args:    []string{"--session", "{sessionId}", "literal; touch marker"},
	}

	if err := CleanupVectorIndex(context.Background(), root, sessionID, config); err != nil {
		t.Fatalf("CleanupVectorIndex() error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "marker")); !os.IsNotExist(err) {
		t.Fatalf("configured argument was interpreted by a shell: %v", err)
	}
}

func TestCleanupVectorIndexPassesAbsoluteProjectRootFromWorkerCwd(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell fixture requires a POSIX executable")
	}
	root := t.TempDir()
	bin := filepath.Join(root, "bin")
	if err := os.MkdirAll(bin, 0o700); err != nil {
		t.Fatal(err)
	}
	command := filepath.Join(bin, "vector-index-root-fixture")
	if err := os.WriteFile(command, []byte("#!/bin/sh\nprintf '%s' \"$OMO_WEBCHAT_PROJECT_ROOT\" > project-root\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Chdir(root)

	if err := CleanupVectorIndex(context.Background(), ".", "chat-0123456789abcdef0123456789abcdef", VectorIndexCleanupConfig{
		Command: "vector-index-root-fixture",
		Args:    []string{"{sessionId}"},
	}); err != nil {
		t.Fatalf("CleanupVectorIndex() error = %v", err)
	}
	got, err := os.ReadFile(filepath.Join(root, "project-root"))
	if err != nil || string(got) != root {
		t.Fatalf("project root environment = %q, %v; want %q", got, err, root)
	}
}

func TestCleanupVectorIndexRequiresASessionScopedCommand(t *testing.T) {
	config := VectorIndexCleanupConfig{Command: "vector-index-cli", Args: []string{"delete-all"}}
	if err := CleanupVectorIndex(context.Background(), t.TempDir(), "chat-0123456789abcdef0123456789abcdef", config); err == nil {
		t.Fatal("CleanupVectorIndex() accepted a command without a session ID argument")
	}
}
