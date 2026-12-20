package accounts

import (
	"errors"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestProjectACLSync_stops_when_private_provisioning_fails(t *testing.T) {
	// Given: the supervisor refuses a reserved namespace collision.
	fixture := newProjectFixture(t, false)
	fixture.supervisor.Fail(privproto.OpProvisionRuntime, errors.New("namespace collision"))
	// When: project synchronization attempts to establish access.
	_, err := fixture.manager.SyncProject(fixture.ctx, fixture.workspace, fixture.projects, true)
	// Then: it fails before any broad ACL can widen private history or runtime.
	if !errors.Is(err, ErrProvisioning) {
		t.Fatalf("sync error = %v, want provisioning refusal", err)
	}
	for _, call := range fixture.supervisor.Calls() {
		if call.Op == privproto.OpApplyACL {
			t.Fatalf("ACL issued after private provisioning refusal: %s", call.Args)
		}
	}
}
