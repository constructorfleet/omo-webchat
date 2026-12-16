package accounts

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// Account operations remain fake (no host accounts). The clone executes real
// Git; runtime reservation materializes its actual non-empty-directory effect.
type runtimeCloneSupervisor struct {
	*privhelper.Fake
	source string
}

func (s runtimeCloneSupervisor) ProvisionRuntime(ctx context.Context, args privproto.ProvisionRuntimeArgs) (privproto.ProvisionRuntimeResult, error) {
	result, err := s.Fake.ProvisionRuntime(ctx, args)
	if err != nil || args.Path == "" {
		return result, err
	}
	return result, os.MkdirAll(filepath.Join(args.Path, ".omo", "webchat-runtime", "v1"), 0o700)
}

func (s runtimeCloneSupervisor) CloneProjectAs(ctx context.Context, args privproto.CloneProjectAsArgs) error {
	if err := s.Fake.CloneProjectAs(ctx, args); err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, "git", "clone", "--no-hardlinks", "--", s.source, args.Dst)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("fixture clone: %w: %s", err, out)
	}
	return nil
}

func TestProjectACLSync_clones_when_runtime_reservation_would_make_destination_nonempty(t *testing.T) {
	// Given: a pending clone and a real empty upstream repository.
	fixture := newCloneFixture(t)
	source := filepath.Join(t.TempDir(), "source.git")
	if out, err := exec.Command("git", "init", "--bare", source).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v: %s", err, out)
	}
	fixture.manager.supervisor = runtimeCloneSupervisor{Fake: fixture.supervisor, source: source}
	// When: normal project provisioning reaches ready.
	awaitProjectState(t, fixture, identity.ProjectProvisioningReady, func() error {
		return fixture.lifecycle.Created(fixture.ctx, fixture.workspace)
	})
	// Then: Git actually landed before the private reservation, not a false skip.
	for _, path := range []string{".git", ".omo/webchat-runtime/v1"} {
		if info, err := os.Stat(filepath.Join(fixture.workspace.Path, path)); err != nil || !info.IsDir() {
			t.Fatalf("missing provisioned %s: %v", path, err)
		}
	}
}
