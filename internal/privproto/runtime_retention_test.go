package privproto

import (
	"strings"
	"testing"
	"time"
)

func runtimeRetentionArgs() RuntimeGitArgs {
	return RuntimeGitArgs{
		ProvisionRuntimeArgs: ProvisionRuntimeArgs{
			RuntimeAccount: RuntimeAccount{Username: "omo-u-aaaaaaaaaa", UID: 1001, GID: 1001},
			Path:           "/projects/workspace",
			ChatID:         "chat-one",
			Generation:     "gen-new",
		},
		WorkspaceID: "ws-one",
		Identity: RuntimeGitIdentity{
			Source: RuntimeFileIdentity{Device: 1, Inode: 2},
		},
	}
}

func runtimeRetentionIdentity() RuntimeGitIdentity {
	return RuntimeGitIdentity{
		Source:     RuntimeFileIdentity{Device: 1, Inode: 2},
		Repository: RuntimeFileIdentity{Device: 1, Inode: 3},
		Worktree:   RuntimeFileIdentity{Device: 1, Inode: 4},
		Baseline:   strings.Repeat("a", 40),
	}
}

func runtimeRetentionNamespace() RuntimeNamespaceIdentity {
	return RuntimeNamespaceIdentity{
		Chat:        RuntimeFileIdentity{Device: 1, Inode: 10},
		State:       RuntimeFileIdentity{Device: 1, Inode: 11},
		Generations: RuntimeFileIdentity{Device: 1, Inode: 12},
		History:     RuntimeFileIdentity{Device: 1, Inode: 13},
	}
}

func runtimeRetentionState(identity RuntimeGitIdentity) RuntimeGitState {
	retiredAt := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	return RuntimeGitState{
		Identity: identity, Namespace: runtimeRetentionNamespace(),
		Root:     RuntimeFileIdentity{Device: 1, Inode: 20},
		Revision: "snapshot-revision", Artifacts: "artifact-fingerprint", Bytes: 9,
		Evidence: true, Scripts: true, Clean: true,
		Operation: "operation-one", RetiredAt: retiredAt, RetainUntil: retiredAt.Add(7 * 24 * time.Hour),
	}
}

func TestRuntimeGitArgs_RetentionActionsValidatePhaseSpecificShapes(t *testing.T) {
	live := runtimeRetentionIdentity()
	base := runtimeRetentionArgs()
	base.Identity = live
	state := runtimeRetentionState(live)
	reuse := runtimeRetentionArgs()
	reuse.Action = RuntimeGitReuse
	reuse.Reuse = &RuntimeReuse{
		Generation: "gen-old", Operation: state.Operation, Namespace: state.Namespace,
	}
	retire := runtimeRetentionArgs()
	retire.Action, retire.Identity = RuntimeGitRetire, live
	retire.State = &state
	retiredIdentity := live
	retiredIdentity.Repository, retiredIdentity.Worktree = RuntimeFileIdentity{}, RuntimeFileIdentity{}
	retiredState := runtimeRetentionState(retiredIdentity)
	retiredState.Phase = "retired"
	retired := runtimeRetentionArgs()
	retired.Action, retired.Identity, retired.State = RuntimeGitRetired, retiredIdentity, &retiredState
	expiringState := retiredState
	expiringState.Phase = "expiring"
	expiring := runtimeRetentionArgs()
	expiring.Action, expiring.Identity, expiring.State = RuntimeGitExpire, retiredIdentity, &expiringState

	for _, test := range []struct {
		name string
		args RuntimeGitArgs
	}{
		{name: "create", args: func() RuntimeGitArgs { a := runtimeRetentionArgs(); a.Action = RuntimeGitCreate; return a }()},
		{name: "reuse", args: reuse},
		{name: "observe", args: func() RuntimeGitArgs { a := base; a.Action = RuntimeGitObserve; return a }()},
		{name: "retire", args: retire},
		{name: "retired without live Git inodes", args: retired},
		{name: "expire without live Git inodes", args: expiring},
	} {
		t.Run(test.name, func(t *testing.T) {
			if err := test.args.Validate(); err != nil {
				t.Fatalf("valid operation rejected: %v", err)
			}
		})
	}
}

func TestRuntimeGitArgs_RetentionActionsRejectInvalidReceiptsAndDestinations(t *testing.T) {
	live := runtimeRetentionIdentity()
	state := runtimeRetentionState(live)

	sameGeneration := runtimeRetentionArgs()
	sameGeneration.Action = RuntimeGitReuse
	sameGeneration.Reuse = &RuntimeReuse{
		Generation: sameGeneration.Generation, Operation: state.Operation, Namespace: state.Namespace,
	}
	if err := sameGeneration.Validate(); err == nil {
		t.Fatal("reuse accepted the active generation as its predecessor")
	}

	missingGitIdentity := runtimeRetentionArgs()
	missingGitIdentity.Action = RuntimeGitRetire
	missingGitIdentity.Identity = live
	missingGitIdentity.Identity.Repository = RuntimeFileIdentity{}
	liveStateWithoutRepository := state
	liveStateWithoutRepository.Identity = missingGitIdentity.Identity
	missingGitIdentity.State = &liveStateWithoutRepository
	if err := missingGitIdentity.Validate(); err == nil {
		t.Fatal("retirement accepted a snapshot without the live repository identity")
	}

	uncertainExpiry := runtimeRetentionArgs()
	uncertainExpiry.Action = RuntimeGitExpire
	uncertainExpiry.Identity = live
	state.Phase = "retiring"
	uncertainExpiry.State = &state
	if err := uncertainExpiry.Validate(); err == nil {
		t.Fatal("expiry accepted an unfinished retirement")
	}

	escaped := runtimeRetentionArgs()
	escaped.Path = "/projects/workspace/../outside"
	if err := escaped.Validate(); err == nil {
		t.Fatal("runtime Git operation accepted an escaped workspace path")
	}
}
