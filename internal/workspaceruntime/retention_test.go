//go:build linux

package workspaceruntime_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	runtime "github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestRuntimeReopen_preservesHistoryAndExpiresEvidenceAfterSevenDays(t *testing.T) {
	// Given
	service, req := fixture(t, "git")
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	service = runtime.New(service.RegistryDir(), runtime.LocalBackend{}, runtime.WithClock(func() time.Time { return now }))
	first, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	evidence := filepath.Join(first.Profile.ArtifactRoot, "evidence", "result.txt")
	script := filepath.Join(first.Profile.ArtifactRoot, "scripts", "check.sh")
	history := filepath.Join(first.Profile.DurableSessionDir, "conversation.jsonl")
	goal := filepath.Join(first.Profile.TaskStateRoot, "goal.json")
	put(t, evidence, "evidence")
	put(t, script, "script")
	put(t, history, "durable conversation")
	put(t, goal, "durable goal")
	items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(items) != 1 || !items[0].Eligible {
		t.Fatalf("preview: %+v %v", items, err)
	}

	// When: clean retirement is followed by a new service opening the same chat.
	if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); err != nil {
		t.Fatal(err)
	}
	reopened := runtime.New(service.RegistryDir(), runtime.LocalBackend{}, runtime.WithClock(func() time.Time { return now }))
	second, err := reopened.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}

	// Then
	if first.Profile.Generation == second.Profile.Generation || first.Profile.TaskStateRoot != second.Profile.TaskStateRoot ||
		first.Profile.DurableSessionDir != second.Profile.DurableSessionDir {
		t.Fatalf("reopen identity: %+v -> %+v", first, second)
	}
	if _, err := os.Lstat(first.CWD()); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("retired worktree remains: %v", err)
	}
	if data, err := os.ReadFile(evidence); err != nil || string(data) != "evidence" {
		t.Fatalf("evidence lost: %q %v", data, err)
	}
	for _, item := range []struct{ path, want string }{
		{history, "durable conversation"},
		{goal, "durable goal"},
	} {
		if data, err := os.ReadFile(item.path); err != nil || string(data) != item.want {
			t.Fatalf("stable data %s = %q, %v", item.path, data, err)
		}
	}
	if _, err := os.Stat(second.CWD()); err != nil {
		t.Fatalf("successor worktree is missing: %v", err)
	}
}

func TestRuntimeTTL_evidenceExpiresOnlyAtSevenDays(t *testing.T) {
	// Given
	service, req := fixture(t, "empty")
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	service = runtime.New(service.RegistryDir(), runtime.LocalBackend{}, runtime.WithClock(func() time.Time { return now }))
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	evidence := filepath.Join(record.Profile.ArtifactRoot, "evidence", "result.txt")
	if err := os.WriteFile(evidence, []byte("evidence"), 0o600); err != nil {
		t.Fatal(err)
	}
	history := filepath.Join(record.Profile.DurableSessionDir, "conversation.jsonl")
	if err := os.WriteFile(history, []byte("history"), 0o600); err != nil {
		t.Fatal(err)
	}
	goal := filepath.Join(record.Profile.TaskStateRoot, "goal.json")
	if err := os.WriteFile(goal, []byte(`{"status":"active"}`), 0o600); err != nil {
		t.Fatal(err)
	}
	items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(items) != 1 {
		t.Fatalf("preview: %+v %v", items, err)
	}

	// When: sweep just before and exactly at the seven-day expiry.
	if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); err != nil {
		t.Fatal(err)
	}
	now = now.Add(7*24*time.Hour - time.Nanosecond)
	if err := service.Sweep(t.Context()); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(evidence); err != nil {
		t.Fatalf("evidence expired early: %v", err)
	}
	now = now.Add(time.Nanosecond)
	if err := service.Sweep(t.Context()); err != nil {
		t.Fatal(err)
	}

	// Then
	if _, err := os.Lstat(record.Profile.ArtifactRoot); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expired generation remains: %v", err)
	}
	for _, path := range []string{history, goal} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("durable state expired with artifacts: %s %v", path, err)
		}
	}
}

func TestRuntimeTTL_explicitOutcomeOnlyBecomesReviewEligible(t *testing.T) {
	for _, outcome := range []string{"failed", "abandoned"} {
		t.Run(outcome, func(t *testing.T) {
			service, req := fixture(t, "empty")
			now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
			service = runtime.New(service.RegistryDir(), runtime.LocalBackend{}, runtime.WithClock(func() time.Time { return now }))
			record, err := service.Ensure(t.Context(), req)
			if err != nil {
				t.Fatal(err)
			}
			list := func(active bool) []runtime.RetainedWork {
				t.Helper()
				items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return active })
				if err != nil {
					t.Fatal(err)
				}
				return items
			}
			items := list(false)
			if len(items) != 1 {
				t.Fatalf("initial review inventory = %+v", items)
			}
			if err := service.MarkOutcome(t.Context(), req.ChatID, req.OwnerKey, outcome, items[0].Revision, func(string) bool { return false }); err != nil {
				t.Fatal(err)
			}
			now = now.Add(30*24*time.Hour - time.Nanosecond)
			if list(false)[0].ReviewEligible {
				t.Fatal("review became eligible too soon")
			}
			now = now.Add(time.Nanosecond)
			service = runtime.New(service.RegistryDir(), runtime.LocalBackend{}, runtime.WithClock(func() time.Time { return now }))
			if !list(false)[0].ReviewEligible || list(true)[0].ReviewEligible {
				t.Fatal("review did not require age and quiescence")
			}
			if err := service.Sweep(t.Context()); err != nil {
				t.Fatal(err)
			}
			if _, err := os.Stat(record.CWD()); err != nil {
				t.Fatal("review TTL deleted working data", err)
			}
		})
	}
}

var (
	errRetirementFailed    = errors.New("retirement failed before filesystem changes")
	errRetirementReplyLost = errors.New("retirement reply lost")
)

type retirementBackend struct {
	local      runtime.LocalBackend
	failBefore bool
	loseReply  bool
}

func (b *retirementBackend) Create(ctx context.Context, record runtime.Record) (runtime.Identity, error) {
	return b.local.Create(ctx, record)
}

func (b *retirementBackend) Inspect(ctx context.Context, record runtime.Record) (runtime.Identity, error) {
	return b.local.Inspect(ctx, record)
}

func (b *retirementBackend) Destroy(ctx context.Context, record runtime.Record) error {
	return b.local.Destroy(ctx, record)
}

func (b *retirementBackend) Lifecycle(ctx context.Context, record runtime.Record, action privproto.RuntimeGitAction, state privproto.RuntimeGitState) (privproto.RuntimeGitState, error) {
	if action == privproto.RuntimeGitRetire && b.failBefore {
		return state, errRetirementFailed
	}
	result, err := b.local.Lifecycle(ctx, record, action, state)
	if err != nil {
		return result, err
	}
	if action == privproto.RuntimeGitRetire && b.loseReply {
		return privproto.RuntimeGitState{}, errRetirementReplyLost
	}
	return result, nil
}

func TestRuntimeReconcile_completedRetirementSurvivesLostReply(t *testing.T) {
	// Given
	initial, req := fixture(t, "empty")
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	backend := &retirementBackend{loseReply: true}
	service := runtime.New(initial.RegistryDir(), backend, runtime.WithClock(func() time.Time { return now }))
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(items) != 1 || !items[0].Eligible {
		t.Fatalf("preview = %+v, %v", items, err)
	}

	// When: the backend completes retirement but its acknowledgement is lost.
	if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); !errors.Is(err, errRetirementReplyLost) {
		t.Fatalf("lost reply = %v", err)
	}
	if _, err := os.Lstat(record.Profile.ArtifactRoot); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("retired generation remains: %v", err)
	}

	// Then: a new service reconciles the owner receipt before creating a successor.
	restarted := runtime.New(service.RegistryDir(), runtime.LocalBackend{}, runtime.WithClock(func() time.Time { return now }))
	reopened, err := restarted.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	if reopened.Profile.Generation == record.Profile.Generation ||
		reopened.Profile.TaskStateRoot != record.Profile.TaskStateRoot ||
		reopened.Profile.DurableSessionDir != record.Profile.DurableSessionDir {
		t.Fatalf("reconciled reopen identity = %+v -> %+v", record.Profile, reopened.Profile)
	}
}

func TestRuntimeReconcile_failedRetirementRemainsProtected(t *testing.T) {
	// Given
	initial, req := fixture(t, "empty")
	backend := &retirementBackend{failBefore: true}
	service := runtime.New(initial.RegistryDir(), backend)
	record, err := service.Ensure(t.Context(), req)
	if err != nil {
		t.Fatal(err)
	}
	items, err := service.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(items) != 1 || !items[0].Eligible {
		t.Fatalf("preview = %+v, %v", items, err)
	}

	// When: retirement fails before the backend changes the generation.
	if err := service.Cleanup(t.Context(), req.ChatID, req.OwnerKey, items[0].Revision); !errors.Is(err, errRetirementFailed) {
		t.Fatalf("failed retirement = %v", err)
	}
	restarted := runtime.New(service.RegistryDir(), runtime.LocalBackend{})
	if _, err := restarted.Ensure(t.Context(), req); !errors.Is(err, runtime.ErrRetained) {
		t.Fatalf("reopen of uncertain generation = %v", err)
	}

	// Then: the unchanged working generation and registration remain available for review.
	if _, err := os.Stat(record.CWD()); err != nil {
		t.Fatalf("working tree was lost: %v", err)
	}
	if _, err := restarted.Lookup(req.ChatID); err != nil {
		t.Fatalf("uncertain registration was lost: %v", err)
	}
	retained, err := restarted.Retained(t.Context(), req.Owner, func(string) bool { return false })
	if err != nil || len(retained) != 1 || retained[0].Eligible || retained[0].CleanupSafe {
		t.Fatalf("uncertain work was marked disposable: %+v, %v", retained, err)
	}
}
