package workspaceruntime_test

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	runtime "github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func fixture(t *testing.T, kind string) (*runtime.Service, runtime.Request) {
	t.Helper()
	root := t.TempDir()
	source := filepath.Join(root, "source")
	if err := os.Mkdir(source, 0o700); err != nil {
		t.Fatal(err)
	}
	if kind == "git" || kind == "unborn" {
		git(t, source, "init", "-q")
	}
	if kind != "empty" {
		put(t, filepath.Join(source, "working.txt"), "original working bytes")
		put(t, filepath.Join(source, ".omo", "omo.jsonc"), `{"task":{"max_concurrency":3}}`)
		put(t, filepath.Join(source, ".omo", "skills", "project", "SKILL.md"), "project skill")
	}
	if kind == "git" {
		git(t, source, "add", "working.txt")
		git(t, source, "-c", "user.name=Fixture", "-c", "user.email=fixture@invalid", "commit", "-qm", "source")
		put(t, filepath.Join(source, "working.txt"), "dirty working bytes")
	}
	req := runtime.Request{WorkspaceID: "ws-one", WorkspaceRoot: source, ChatID: "chat-one", Owner: "local", OwnerKey: "local", AgentDir: filepath.Join(root, "home", ".omo", "agent")}
	return runtime.New(filepath.Join(root, "registry"), runtime.LocalBackend{}), req
}

func TestRuntimeCreate_private_default_preserves_source_and_config(t *testing.T) {
	// Given: dirty Git source plus existing project configuration.
	service, req := fixture(t, "git")
	head := git(t, req.WorkspaceRoot, "rev-parse", "HEAD")
	index, err := os.ReadFile(filepath.Join(req.WorkspaceRoot, ".git", "index"))
	if err != nil {
		t.Fatal(err)
	}
	// When
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	// Then: work happens in private Git, never in the logical source.
	if record.Profile.Mode != "isolated" || record.Profile.WorkspaceRoot != req.WorkspaceRoot || record.Profile.WorkspaceID != req.WorkspaceID {
		t.Fatalf("profile = %+v", record.Profile)
	}
	if record.CWD() == req.WorkspaceRoot || !strings.HasPrefix(record.CWD(), record.Profile.ArtifactRoot+string(filepath.Separator)) {
		t.Fatal(record)
	}
	if got := strings.TrimSpace(git(t, record.CWD(), "rev-parse", "--path-format=absolute", "--git-common-dir")); got != filepath.Join(record.Profile.ArtifactRoot, "repo.git") {
		t.Fatalf("common Git directory = %s", got)
	}
	for _, rel := range []string{"working.txt", ".omo/omo.jsonc", ".omo/skills/project/SKILL.md"} {
		source, err := os.ReadFile(filepath.Join(req.WorkspaceRoot, rel))
		if err != nil {
			t.Fatal(err)
		}
		copy, err := os.ReadFile(filepath.Join(record.CWD(), rel))
		if err != nil || string(copy) != string(source) {
			t.Fatalf("snapshot %s: %q %v", rel, copy, err)
		}
	}
	if _, err := os.Lstat(filepath.Join(record.CWD(), ".omo", "webchat-runtime")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("managed subtree copied: %v", err)
	}
	after, err := os.ReadFile(filepath.Join(req.WorkspaceRoot, ".git", "index"))
	if err != nil || !reflect.DeepEqual(index, after) || git(t, req.WorkspaceRoot, "rev-parse", "HEAD") != head {
		t.Fatal("source Git changed")
	}
	if _, err := os.Lstat(filepath.Join(record.Profile.ArtifactRoot, "repo.git", "objects", "info", "alternates")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("shared objects: %v", err)
	}
	wantHistory := filepath.Join(req.AgentDir, "sessions", "webchat-private", "local", "chat-one")
	if record.Profile.DurableSessionDir != wantHistory {
		t.Fatalf("history = %q", record.Profile.DurableSessionDir)
	}
}

func TestRuntimeNonGit_creates_private_baseline_without_initializing_source(t *testing.T) {
	for _, kind := range []string{"non-git", "empty", "unborn"} {
		t.Run(kind, func(t *testing.T) {
			// Given
			service, req := fixture(t, kind)
			// When
			record, err := service.Ensure(t.Context(), req)
			if err != nil {
				t.Fatal(err)
			}
			// Then
			git(t, record.CWD(), "rev-parse", "--verify", "HEAD")
			if kind != "unborn" {
				if _, err := os.Lstat(filepath.Join(req.WorkspaceRoot, ".git")); !errors.Is(err, os.ErrNotExist) {
					t.Fatalf("source initialized: %v", err)
				}
			} else {
				cmd := exec.Command("git", "-C", req.WorkspaceRoot, "rev-parse", "--verify", "HEAD")
				if err := cmd.Run(); err == nil {
					t.Fatal("source committed")
				}
			}
		})
	}
}

func TestRuntimeOpen_reuses_registered_generation_and_rejects_replaced_source(t *testing.T) {
	// Given
	service, req := fixture(t, "git")
	first, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	put(t, filepath.Join(first.CWD(), "unfinished.txt"), "retain")
	// When: a new service opens the durable registry.
	reopened := runtime.New(service.RegistryDir(), runtime.LocalBackend{})
	second, err := reopened.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	// Then: private history/task/generation identity and unfinished bytes survive.
	if !reflect.DeepEqual(first, second) {
		t.Fatalf("identity changed: %+v -> %+v", first, second)
	}
	if data, err := os.ReadFile(filepath.Join(second.CWD(), "unfinished.txt")); err != nil || string(data) != "retain" {
		t.Fatalf("unfinished work: %q %v", data, err)
	}
	if err := os.Rename(req.WorkspaceRoot, req.WorkspaceRoot+"-old"); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(req.WorkspaceRoot, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := reopened.Ensure(t.Context(), req); !errors.Is(err, runtime.ErrIdentityChanged) {
		t.Fatalf("replaced source accepted: %v", err)
	}
}

func TestRuntimeReconcile_registryTimestampsUseInjectedClock(t *testing.T) {
	start := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	service, req := fixture(t, "empty")
	service = runtime.New(service.RegistryDir(), runtime.LocalBackend{}, runtime.WithClock(func() time.Time {
		return start
	}))

	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	if !record.CreatedAt.Equal(start) || !record.UpdatedAt.Equal(start) {
		t.Fatalf("created timestamps = %s, %s; want %s", record.CreatedAt, record.UpdatedAt, start)
	}

	reopened := runtime.New(service.RegistryDir(), runtime.LocalBackend{}, runtime.WithClock(func() time.Time {
		return start.Add(24 * time.Hour)
	}))
	reused, err := reopened.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	if !reused.CreatedAt.Equal(start) || !reused.UpdatedAt.Equal(start) {
		t.Fatalf("reopened timestamps changed: %s, %s", reused.CreatedAt, reused.UpdatedAt)
	}
}

func TestRuntimeCleanup_requires_current_preview_and_clean_baseline(t *testing.T) {
	t.Run("preview revision conflict", func(t *testing.T) {
		service, req := fixture(t, "non-git")
		record, err := service.Ensure(t.Context(), req)
		if err != nil {
			t.Fatal(err)
		}
		items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
		if err != nil || len(items) != 1 || !items[0].Eligible {
			t.Fatalf("retained = %+v, %v", items, err)
		}
		if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, "stale"); !errors.Is(err, runtime.ErrIdentityChanged) {
			t.Fatalf("stale revision cleanup = %v", err)
		}
		if _, err := os.Stat(record.CWD()); err != nil {
			t.Fatalf("stale preview removed worktree: %v", err)
		}
		if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); err != nil {
			t.Fatal(err)
		}
		if _, err := os.Lstat(record.Profile.ArtifactRoot); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("artifact root remains: %v", err)
		}
		if _, err := service.Lookup(req.ChatID); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("registry remains: %v", err)
		}
	})

	t.Run("dirty work remains visible", func(t *testing.T) {
		service, req := fixture(t, "non-git")
		record, err := service.Ensure(t.Context(), req)
		if err != nil {
			t.Fatal(err)
		}
		put(t, filepath.Join(record.CWD(), "unfinished.txt"), "keep me")
		items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
		if err != nil || len(items) != 1 || items[0].Eligible || items[0].Reason != "worktree contains uncommitted or untracked work" {
			t.Fatalf("retained dirty work = %+v, %v", items, err)
		}
		if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); !errors.Is(err, runtime.ErrRetained) {
			t.Fatalf("dirty cleanup = %v", err)
		}
		if data, err := os.ReadFile(filepath.Join(record.CWD(), "unfinished.txt")); err != nil || string(data) != "keep me" {
			t.Fatalf("unfinished work = %q, %v", data, err)
		}
	})
}

func TestRuntimeCleanup_retains_registered_child_worktree(t *testing.T) {
	service, req := fixture(t, "non-git")
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	repository := filepath.Join(record.Profile.ArtifactRoot, "repo.git")
	childCWD := filepath.Join(record.Profile.ArtifactRoot, "worktrees", "task-child")
	head := strings.TrimSpace(git(t, record.CWD(), "rev-parse", "HEAD"))
	git(t, record.CWD(), "worktree", "add", "--detach", childCWD, head)
	put(t, filepath.Join(childCWD, "unfinished.txt"), "keep child work")
	registry := filepath.Join(record.Profile.TaskStateRoot, "worktrees")
	if err := os.MkdirAll(registry, 0o700); err != nil {
		t.Fatal(err)
	}
	registration := `{"version":1,"taskId":"task-child","owner":"local","chatId":"chat-one","generation":"` + record.Profile.Generation + `","repository":"` + repository + `","cwd":"` + childCWD + `","status":"retained","unfinishedDescendants":[]}`
	put(t, filepath.Join(registry, "task-child.json"), registration)

	items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(items) != 1 || items[0].Eligible || items[0].Reason != "registered child work requires separate review" {
		t.Fatalf("retained child generation = %+v, %v", items, err)
	}
	if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); !errors.Is(err, runtime.ErrRetained) {
		t.Fatalf("parent cleanup = %v", err)
	}
	if data, err := os.ReadFile(filepath.Join(childCWD, "unfinished.txt")); err != nil || string(data) != "keep child work" {
		t.Fatalf("child work = %q, %v", data, err)
	}
	if !strings.Contains(git(t, repository, "worktree", "list", "--porcelain"), "worktree "+childCWD+"\n") {
		t.Fatal("child Git worktree registration was removed")
	}
}

func TestRuntimeReconcile_parkedChildSurvivesRestart(t *testing.T) {
	service, req := fixture(t, "non-git")
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	repository := filepath.Join(record.Profile.ArtifactRoot, "repo.git")
	childCWD := filepath.Join(record.Profile.ArtifactRoot, "worktrees", "task-child")
	head := strings.TrimSpace(git(t, record.CWD(), "rev-parse", "HEAD"))
	git(t, record.CWD(), "worktree", "add", "--detach", childCWD, head)
	put(t, filepath.Join(childCWD, "unfinished.txt"), "preserve parked work")
	registry := filepath.Join(record.Profile.TaskStateRoot, "worktrees")
	registration := `{"version":1,"taskId":"task-child","owner":"local","chatId":"` + req.ChatID +
		`","generation":"` + record.Profile.Generation + `","repository":"` + repository +
		`","cwd":"` + childCWD + `","status":"retained","unfinishedDescendants":[]}`
	put(t, filepath.Join(registry, "task-child.json"), registration)

	restarted := runtime.New(service.RegistryDir(), runtime.LocalBackend{})
	items, err := restarted.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(items) != 1 || items[0].Eligible || items[0].Reason != "registered child work requires separate review" {
		t.Fatalf("restarted inventory = %+v, %v", items, err)
	}
	if err := restarted.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); !errors.Is(err, runtime.ErrRetained) {
		t.Fatalf("parked child cleanup = %v", err)
	}
	if data, err := os.ReadFile(filepath.Join(childCWD, "unfinished.txt")); err != nil || string(data) != "preserve parked work" {
		t.Fatalf("parked child data = %q, %v", data, err)
	}
	if !strings.Contains(git(t, repository, "worktree", "list", "--porcelain"), "worktree "+childCWD+"\n") {
		t.Fatal("parked child registration was removed after restart")
	}
}

func TestRuntimeCleanup_refusesSharedGitMutationLock(t *testing.T) {
	service, req := fixture(t, "non-git")
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(items) != 1 || !items[0].Eligible {
		t.Fatalf("preview = %+v, %v", items, err)
	}
	lock := filepath.Join(record.Profile.ArtifactRoot, "repo.git", "webchat-worktrees.lock")
	if err := os.WriteFile(lock, []byte("owned by node 7"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); !errors.Is(err, runtime.ErrIdentityChanged) {
		t.Fatalf("cleanup under shared Git lock = %v", err)
	}
	if _, err := os.Stat(record.CWD()); err != nil {
		t.Fatalf("primary worktree was removed during child mutation: %v", err)
	}
	if _, err := service.Lookup(req.ChatID); err != nil {
		t.Fatalf("registry was removed during child mutation: %v", err)
	}
	if data, err := os.ReadFile(lock); err != nil || string(data) != "owned by node 7" {
		t.Fatalf("foreign lock was removed or modified: %q %v", data, err)
	}
}

func TestRuntimeCleanup_previewRevisionTracksGitWorktreeContent(t *testing.T) {
	service, req := fixture(t, "non-git")
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(items) != 1 || !items[0].Eligible {
		t.Fatalf("preview = %+v, %v", items, err)
	}
	put(t, filepath.Join(record.CWD(), "working.txt"), "changed after preview")
	if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); !errors.Is(err, runtime.ErrIdentityChanged) {
		t.Fatalf("changed worktree preview = %v", err)
	}
	if data, err := os.ReadFile(filepath.Join(record.CWD(), "working.txt")); err != nil || string(data) != "changed after preview" {
		t.Fatalf("changed worktree was lost: %q %v", data, err)
	}
}

func TestRuntimeCleanup_previewRevisionTracksUntrackedContent(t *testing.T) {
	service, req := fixture(t, "non-git")
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(record.CWD(), "untracked.txt")
	put(t, path, "before preview")
	items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(items) != 1 || items[0].Eligible {
		t.Fatalf("dirty preview = %+v, %v", items, err)
	}
	put(t, path, "after preview")
	if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); !errors.Is(err, runtime.ErrIdentityChanged) {
		t.Fatalf("changed untracked preview = %v", err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "after preview" {
		t.Fatalf("untracked work was lost: %q %v", data, err)
	}
}

func TestRuntimeInventoryMarksActiveWorkRequiresExplicitDiscard(t *testing.T) {
	service, req := fixture(t, "non-git")
	if _, err := service.Ensure(t.Context(), req); err != nil {
		t.Fatal(err)
	}
	items, err := service.Retained(t.Context(), req.Owner, func(chatID string) bool { return chatID == req.ChatID })
	if err != nil || len(items) != 1 || !items[0].Active || !items[0].CleanupSafe || items[0].Eligible ||
		items[0].Reason != "active session requires explicit discard" {
		t.Fatalf("active work preview = %+v, %v", items, err)
	}
}

func TestRuntimeShared_uses_source_as_the_shared_cwd(t *testing.T) {
	service, req := fixture(t, "empty")
	req.Mode = "shared"
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	if record.Profile.Mode != "shared" || record.CWD() != req.WorkspaceRoot {
		t.Fatalf("shared profile = %+v, CWD = %q", record.Profile, record.CWD())
	}
	assertSharedReservedRuntimeOnly(t, req.WorkspaceRoot, []string{"webchat-runtime"})
}

func TestRuntimeShared_uses_source_cwd_and_actor_private_runtime_roots(t *testing.T) {
	service, req := fixture(t, "non-git")
	req.Mode = "shared"
	alice := req
	alice.Owner, alice.OwnerKey = "alice", "alice"
	alice.AgentDir = filepath.Join(filepath.Dir(req.AgentDir), "alice", ".omo", "agent")
	bob := req
	bob.Owner, bob.OwnerKey = "bob", "bob"
	bob.AgentDir = filepath.Join(filepath.Dir(req.AgentDir), "bob", ".omo", "agent")

	aliceRecord, err := service.Ensure(t.Context(), alice)
	if err != nil {
		t.Fatal(err)
	}
	bobRecord, err := service.Ensure(t.Context(), bob)
	if err != nil {
		t.Fatal(err)
	}
	if aliceRecord.Profile.Mode != "shared" || bobRecord.Profile.Mode != "shared" {
		t.Fatalf("profiles = %q and %q, want shared", aliceRecord.Profile.Mode, bobRecord.Profile.Mode)
	}
	if aliceRecord.CWD() != req.WorkspaceRoot || bobRecord.CWD() != req.WorkspaceRoot {
		t.Fatalf("shared CWDs = %q and %q, want source %q", aliceRecord.CWD(), bobRecord.CWD(), req.WorkspaceRoot)
	}
	if aliceRecord.Profile.ArtifactRoot == bobRecord.Profile.ArtifactRoot ||
		aliceRecord.Profile.TaskStateRoot == bobRecord.Profile.TaskStateRoot ||
		aliceRecord.Profile.DurableSessionDir == bobRecord.Profile.DurableSessionDir {
		t.Fatalf("actor runtime roots were shared: alice=%+v bob=%+v", aliceRecord.Profile, bobRecord.Profile)
	}
	if _, err := os.Stat(filepath.Join(req.WorkspaceRoot, ".git")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("shared source was initialized: %v", err)
	}
	assertSharedReservedRuntimeOnly(t, req.WorkspaceRoot, []string{"omo.jsonc", "skills", "webchat-runtime"})
}

func assertSharedReservedRuntimeOnly(t *testing.T, workspaceRoot string, want []string) {
	t.Helper()
	entries, err := os.ReadDir(filepath.Join(workspaceRoot, ".omo"))
	if err != nil {
		t.Fatal(err)
	}
	got := make([]string, len(entries))
	for i, entry := range entries {
		got[i] = entry.Name()
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("shared runtime .omo entries = %v, want %v", got, want)
	}
	if info, err := os.Stat(filepath.Join(workspaceRoot, ".omo", "webchat-runtime")); err != nil || !info.IsDir() {
		t.Fatalf("reserved runtime namespace = %v (%v)", info, err)
	}
}

type observingBackend struct {
	service  **runtime.Service
	local    runtime.LocalBackend
	observed bool
}

func (b *observingBackend) Create(ctx context.Context, record runtime.Record) (runtime.Identity, error) {
	prior, err := (*b.service).Lookup(record.Profile.ChatID)
	if err != nil || prior.Status != "preparing" || prior.Profile != record.Profile {
		return runtime.Identity{}, errors.New("runtime used before durable registration")
	}
	b.observed = true
	return b.local.Create(ctx, record)
}

func (b *observingBackend) Inspect(ctx context.Context, record runtime.Record) (runtime.Identity, error) {
	return b.local.Inspect(ctx, record)
}

func (b *observingBackend) Destroy(ctx context.Context, record runtime.Record) error {
	return b.local.Destroy(ctx, record)
}

func (b *observingBackend) Lifecycle(ctx context.Context, record runtime.Record, action privproto.RuntimeGitAction, state privproto.RuntimeGitState) (privproto.RuntimeGitState, error) {
	return b.local.Lifecycle(ctx, record, action, state)
}

func TestRuntimeCreate_registers_before_backend_use(t *testing.T) {
	// Given
	original, req := fixture(t, "empty")
	var service *runtime.Service
	backend := &observingBackend{service: &service}
	service = runtime.New(original.RegistryDir(), backend)
	// When
	_, err := service.Ensure(t.Context(), req)
	// Then
	if err != nil || !backend.observed {
		t.Fatalf("registration barrier: %v observed=%v", err, backend.observed)
	}
}

func put(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func git(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v %s", args, err, out)
	}
	return string(out)
}
