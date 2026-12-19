package privhelper

import (
	"errors"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestRuntimeFake_keeps_operation_results_independent_when_both_families_are_used(t *testing.T) {
	// Given: distinct results/failures for runtime, version and update operations.
	fake := NewFake()
	defer fake.Close()
	want := privproto.ProvisionRuntimeResult{OwnerKey: "omo-u-aaaaaaaaaa-20001", StateRoot: "/project/.omo/webchat-runtime/v1/owner/chat/state"}
	if err := fake.SetResult(privproto.OpProvisionRuntime, want); err != nil {
		t.Fatal(err)
	}
	if err := fake.SetResult(privproto.OpInstallationVersion, struct {
		Version string `json:"version"`
	}{Version: "5.1.108"}); err != nil {
		t.Fatal(err)
	}
	refused := errors.New("installation refused")
	fake.Fail(privproto.OpUpdateInstallation, refused)
	// When: a consumer uses both operation families.
	result, runtimeErr := fake.ProvisionRuntime(t.Context(), privproto.ProvisionRuntimeArgs{Path: "/project"})
	version, versionErr := fake.InstallationVersion(t.Context())
	updateErr := fake.UpdateInstallation(t.Context())
	// Then: their distinct contracts survive without aliasing or dropped methods.
	if runtimeErr != nil || result != want || versionErr != nil || version != "5.1.108" || !errors.Is(updateErr, refused) {
		t.Fatalf("runtime=%+v %v version=%q %v update=%v", result, runtimeErr, version, versionErr, updateErr)
	}
}
