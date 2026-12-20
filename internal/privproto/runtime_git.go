package privproto

import (
	"fmt"
	"regexp"
)

const OpRuntimeGit Op = "runtime-git"

type RuntimeGitAction string

const (
	RuntimeGitCreate  RuntimeGitAction = "create"
	RuntimeGitReuse   RuntimeGitAction = "reuse"
	RuntimeGitInspect RuntimeGitAction = "inspect"
	RuntimeGitDestroy RuntimeGitAction = "destroy"
)

type (
	RuntimeFileIdentity struct {
		Device uint64 `json:"device"`
		Inode  uint64 `json:"inode"`
	}
	RuntimeGitIdentity struct {
		Source       RuntimeFileIdentity `json:"source"`
		Repository   RuntimeFileIdentity `json:"repository"`
		Worktree     RuntimeFileIdentity `json:"worktree"`
		SourceCommit string              `json:"sourceCommit,omitempty"`
		Baseline     string              `json:"baseline"`
	}
)

type RuntimeGitArgs struct {
	ProvisionRuntimeArgs
	Action      RuntimeGitAction   `json:"action"`
	WorkspaceID string             `json:"workspaceId"`
	Identity    RuntimeGitIdentity `json:"identity"`
	Reuse       *RuntimeReuse      `json:"reuse,omitempty"`
	State       *RuntimeGitState   `json:"state,omitempty"`
}

var gitObjectID = regexp.MustCompile(`^(?:[a-f0-9]{40}|[a-f0-9]{64})$`)

func (a RuntimeGitArgs) Validate() error {
	if err := a.ProvisionRuntimeArgs.Validate(); err != nil {
		return err
	}
	if a.ChatID == "" || !runtimeID.MatchString(a.WorkspaceID) || a.Identity.Source.Inode == 0 {
		return fmt.Errorf("%w: registered runtime identity required", ErrRejected)
	}
	if a.Reuse != nil && (!runtimeID.MatchString(a.Reuse.Generation) || !runtimeID.MatchString(a.Reuse.Operation) || !a.Reuse.Namespace.Valid()) {
		return fmt.Errorf("%w: invalid runtime reuse receipt", ErrRejected)
	}
	switch a.Action {
	case RuntimeGitCreate:
		if a.Reuse != nil || a.State != nil || a.Identity.Baseline != "" || a.Identity.Repository.Inode != 0 || a.Identity.Worktree.Inode != 0 {
			return fmt.Errorf("%w: new generation required", ErrRejected)
		}
	case RuntimeGitReuse:
		if a.Reuse == nil || a.Reuse.Generation == a.Generation || a.State != nil ||
			a.Identity.Baseline != "" || a.Identity.Repository.Inode != 0 || a.Identity.Worktree.Inode != 0 {
			return fmt.Errorf("%w: reuse receipt required", ErrRejected)
		}
	case RuntimeGitInspect, RuntimeGitDestroy:
		if a.Reuse != nil || a.State != nil || !validLiveRuntimeIdentity(a.Identity) {
			return fmt.Errorf("%w: existing generation required", ErrRejected)
		}
	case RuntimeGitObserve:
		if a.Reuse != nil || a.State != nil || !validLiveRuntimeIdentity(a.Identity) {
			return fmt.Errorf("%w: live generation required", ErrRejected)
		}
	case RuntimeGitRetire:
		if a.Reuse != nil || !validLiveRuntimeIdentity(a.Identity) || !validRetentionState(a.State, a.Identity) ||
			a.State.Phase != "" || a.State.Revision == "" {
			return fmt.Errorf("%w: live retention snapshot required", ErrRejected)
		}
	case RuntimeGitRetired:
		if a.Reuse != nil || !validRetainedRuntimeIdentity(a.Identity) || !validRetentionState(a.State, a.Identity) ||
			(a.State.Phase != "retiring" && a.State.Phase != "retired" && a.State.Phase != "expiring" && a.State.Phase != "expired") {
			return fmt.Errorf("%w: retained generation receipt required", ErrRejected)
		}
	case RuntimeGitExpire:
		if a.Reuse != nil || !validRetainedRuntimeIdentity(a.Identity) || !validRetentionState(a.State, a.Identity) ||
			(a.State.Phase != "retired" && a.State.Phase != "expiring") || a.State.RetainUntil.IsZero() {
			return fmt.Errorf("%w: expired-artifact receipt required", ErrRejected)
		}
	default:
		return fmt.Errorf("%w: unsupported runtime Git action", ErrRejected)
	}
	if a.Identity.SourceCommit != "" && !gitObjectID.MatchString(a.Identity.SourceCommit) {
		return fmt.Errorf("%w: invalid source commit", ErrRejected)
	}
	return nil
}

func validLiveRuntimeIdentity(identity RuntimeGitIdentity) bool {
	return gitObjectID.MatchString(identity.Baseline) && identity.Repository.Inode != 0 && identity.Worktree.Inode != 0
}

func validRetainedRuntimeIdentity(identity RuntimeGitIdentity) bool {
	return gitObjectID.MatchString(identity.Baseline)
}

func validRetentionState(state *RuntimeGitState, identity RuntimeGitIdentity) bool {
	return state != nil && runtimeID.MatchString(state.Operation) && state.Namespace.Valid() &&
		state.Identity == identity && state.Root.Inode != 0 && state.Revision != "" && state.Clean && state.Bytes >= 0 &&
		!state.RetiredAt.IsZero() && !state.RetainUntil.IsZero()
}
