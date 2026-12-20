//go:build linux

package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

func TestRuntimeCreate_privileged_git_runs_as_owner_and_reuses_private_storage(t *testing.T) {
	// Given: the real RPC supervisor, source Git and a registered source inode.
	fx, project := runtimeFixture(t)
	runtimeGit(t, project, "init", "-q")
	if err := os.WriteFile(filepath.Join(project, "work.txt"), []byte("source unchanged"), 0o644); err != nil {
		t.Fatal(err)
	}
	var stat unix.Stat_t
	if err := unix.Stat(project, &stat); err != nil {
		t.Fatal(err)
	}
	client := runtimeSocketClient(t, fx)
	args := privproto.RuntimeGitArgs{
		ProvisionRuntimeArgs: privproto.ProvisionRuntimeArgs{RuntimeAccount: runtimeTestAccount(), Path: project, ChatID: "chat-1", Generation: "gen-1"},
		WorkspaceID:          "ws-primary", Action: privproto.RuntimeGitCreate,
		Identity: privproto.RuntimeGitIdentity{Source: privproto.RuntimeFileIdentity{Device: stat.Dev, Inode: stat.Ino}},
	}
	// When
	created, err := client.RuntimeGit(t.Context(), args)
	if err != nil {
		t.Fatal(err)
	}
	// Then: inspection reuses the same inode/baseline, not a new checkout.
	args.Action, args.Identity = privproto.RuntimeGitInspect, created
	inspected, err := client.RuntimeGit(t.Context(), args)
	if err != nil {
		t.Fatal(err)
	}
	if inspected != created || created.Baseline == "" {
		t.Fatalf("identity drift: %+v -> %+v", created, inspected)
	}
	if data, err := os.ReadFile(filepath.Join(project, "work.txt")); err != nil || string(data) != "source unchanged" {
		t.Fatalf("source changed: %q %v", data, err)
	}
	args.Action = "delete"
	if _, err := client.RuntimeGit(t.Context(), args); err == nil {
		t.Fatal("untyped destructive operation admitted")
	}
	args.Action = privproto.RuntimeGitDestroy
	if _, err := client.RuntimeGit(t.Context(), args); err != nil {
		t.Fatal(err)
	}
	owner := runtimeTestAccount()
	ownerKey := fmt.Sprintf("%s-%d", owner.Username, owner.UID)
	runtimeRoot := filepath.Join(project, ".omo", "webchat-runtime", "v1", ownerKey, "chat-1", "generations", "gen-1")
	if _, err := os.Lstat(runtimeRoot); !os.IsNotExist(err) {
		t.Fatalf("private generation remains: %v", err)
	}
	if data, err := os.ReadFile(filepath.Join(project, "work.txt")); err != nil || string(data) != "source unchanged" {
		t.Fatalf("source changed during cleanup: %q %v", data, err)
	}
	ledgerDir := filepath.Join(fx.state, ".omo", "webchat-runtime")
	entries, err := os.ReadDir(ledgerDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		raw, err := os.ReadFile(filepath.Join(ledgerDir, entry.Name()))
		if err != nil {
			t.Fatal(err)
		}
		var registered runtimeDirectory
		if err := json.Unmarshal(raw, &registered); err != nil {
			t.Fatal(err)
		}
		if registered.Path == runtimeRoot || strings.HasPrefix(registered.Path, runtimeRoot+string(filepath.Separator)) {
			t.Fatalf("destroyed runtime inode remains registered: %s", registered.Path)
		}
	}
}

func TestRuntimeRetention_ownerWorkerReopensAndExpiresOnlyVerifiedArtifacts(t *testing.T) {
	// Given
	fx, project := runtimeFixture(t)
	runtimeGit(t, project, "init", "-q")
	if err := os.WriteFile(filepath.Join(project, "work.txt"), []byte("source"), 0o644); err != nil {
		t.Fatal(err)
	}
	var stat unix.Stat_t
	if err := unix.Stat(project, &stat); err != nil {
		t.Fatal(err)
	}
	client := runtimeSocketClient(t, fx)
	args := privproto.RuntimeGitArgs{
		ProvisionRuntimeArgs: privproto.ProvisionRuntimeArgs{
			RuntimeAccount: runtimeTestAccount(), Path: project, ChatID: "chat-retention", Generation: "gen-old",
		},
		WorkspaceID: "ws-primary", Action: privproto.RuntimeGitCreate,
		Identity: privproto.RuntimeGitIdentity{Source: privproto.RuntimeFileIdentity{Device: stat.Dev, Inode: stat.Ino}},
	}
	created, err := client.RuntimeGit(t.Context(), args)
	if err != nil {
		t.Fatal(err)
	}
	owner := runtimeTestAccount()
	ownerKey := fmt.Sprintf("%s-%d", owner.Username, owner.UID)
	chatRoot := filepath.Join(project, ".omo", "webchat-runtime", "v1", ownerKey, "chat-retention")
	oldRoot := filepath.Join(chatRoot, "generations", "gen-old")
	evidence := filepath.Join(oldRoot, "evidence", "result.json")
	script := filepath.Join(oldRoot, "scripts", "verify.sh")
	writeOwned := func(path string, data []byte) {
		t.Helper()
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		if os.Geteuid() != owner.UID {
			if err := os.Chown(path, owner.UID, owner.GID); err != nil {
				t.Fatal(err)
			}
		}
	}
	writeOwned(evidence, []byte("evidence"))
	writeOwned(script, []byte("script"))
	args.Action, args.Identity = privproto.RuntimeGitObserve, created
	state, err := client.RuntimeGitLifecycle(t.Context(), args)
	if err != nil || !state.Clean || !state.Evidence || !state.Scripts || state.Bytes == 0 {
		t.Fatalf("owner observation = %+v, %v", state, err)
	}
	state.Operation = "retire-operation"
	state.RetiredAt = time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	state.RetainUntil = state.RetiredAt.Add(7 * 24 * time.Hour)

	// When: retirement preserves artifacts, a registered successor reuses stable roots,
	// and expiry refuses changed evidence before it removes a verified snapshot.
	args.Action, args.State = privproto.RuntimeGitRetire, &state
	retired, err := client.RuntimeGitLifecycle(t.Context(), args)
	if err != nil {
		t.Fatal(err)
	}
	if retired.Phase != "retired" || !retired.Evidence || !retired.Scripts {
		t.Fatalf("retirement state = %+v", retired)
	}
	for _, name := range []string{"repo.git", "worktrees", "tmp"} {
		if _, err := os.Lstat(filepath.Join(oldRoot, name)); !os.IsNotExist(err) {
			t.Fatalf("working artifact %s remains: %v", name, err)
		}
	}
	for _, path := range []string{evidence, script} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("retained artifact %s: %v", path, err)
		}
	}

	reuse := args
	reuse.Generation = "gen-new"
	reuse.Action = privproto.RuntimeGitReuse
	reuse.Identity = privproto.RuntimeGitIdentity{Source: created.Source}
	reuse.State = nil
	reuse.Reuse = &privproto.RuntimeReuse{Generation: "gen-old", Operation: retired.Operation, Namespace: retired.Namespace}
	newIdentity, err := client.RuntimeGit(t.Context(), reuse)
	if err != nil {
		t.Fatal(err)
	}
	newRoot := filepath.Join(chatRoot, "generations", "gen-new")
	if _, err := os.Stat(filepath.Join(newRoot, "worktrees", "primary")); err != nil {
		t.Fatalf("successor worktree: %v", err)
	}
	if newIdentity.Worktree.Inode == created.Worktree.Inode {
		t.Fatal("successor reused the retired worktree identity")
	}

	writeOwned(evidence, []byte("changed evidence"))
	args.Action, args.State = privproto.RuntimeGitExpire, &retired
	if _, err := client.RuntimeGitLifecycle(t.Context(), args); err == nil {
		t.Fatal("expiry accepted changed retained evidence")
	}
	if data, err := os.ReadFile(evidence); err != nil || string(data) != "changed evidence" {
		t.Fatalf("changed evidence was lost: %q %v", data, err)
	}
	writeOwned(evidence, []byte("evidence"))
	expired, err := client.RuntimeGitLifecycle(t.Context(), args)
	if err != nil {
		t.Fatal(err)
	}

	// Then
	if expired.Phase != "expired" || expired.Evidence || expired.Scripts || expired.Bytes != 0 {
		t.Fatalf("expired state = %+v", expired)
	}
	if _, err := os.Lstat(oldRoot); !os.IsNotExist(err) {
		t.Fatalf("retired generation remains: %v", err)
	}
	if _, err := os.Stat(filepath.Join(newRoot, "repo.git")); err != nil {
		t.Fatalf("successor was affected by old-generation expiry: %v", err)
	}
	if _, err := os.Stat(filepath.Join(chatRoot, "state")); err != nil {
		t.Fatalf("stable task state was removed: %v", err)
	}
}
