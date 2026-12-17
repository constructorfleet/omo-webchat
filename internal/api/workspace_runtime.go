package api

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

func unsupportedWorkspaceRuntime(err error) *wsbridge.ChatAdmissionError {
	if errors.Is(err, workspaceruntime.ErrUnsupported) {
		return &wsbridge.ChatAdmissionError{
			Code:    "workspace_runtime_unsupported",
			Message: "Managed private workspace execution is unavailable on this platform. Use a supported Linux deployment.",
		}
	}
	return nil
}

// Run always installs this option. Standalone transport/metadata fixtures can
// still construct the API without a filesystem or engine provisioning backend.
func withWorkspaceRuntime() Option {
	return func(s *Server) {
		var backend workspaceruntime.Backend = workspaceruntime.LocalBackend{}
		if s.cfg.MultiUser {
			backend = privilegedRuntime{s: s}
		}
		s.runtimes = workspaceruntime.New(filepath.Join(s.cursors.StateDir(), "workspace-runtimes"), backend, workspaceruntime.WithClock(s.now))
	}
}

func (s *Server) ensureChatRuntime(ctx context.Context, chat cursorstore.Chat) (workspaceruntime.Record, error) {
	workspace, err := s.cursors.GetWorkspace(chat.WorkspaceID)
	if err != nil {
		return workspaceruntime.Record{}, err
	}
	owner := chat.AccessOwner(s.singleUser())
	sharedActor, hasSharedActor := session.SharedActorContextFrom(ctx)
	if chat.Mode == cursorstore.ChatModeShared {
		if !hasSharedActor || sharedActor.ID == "" {
			return workspaceruntime.Record{}, &wsbridge.ChatAdmissionError{Code: "shared_actor_required", Message: "Shared runtime requires an authenticated actor binding."}
		}
		owner = sharedActor.ID
	}
	var agent string
	if chat.Mode == cursorstore.ChatModeShared {
		agent, err = s.agentDirForUser(owner)
	} else {
		agent, err = s.agentDirForChat(chat)
	}
	if err != nil {
		return workspaceruntime.Record{}, err
	}
	ownerKey := "local"
	if s.cfg.MultiUser {
		account, ok := s.identities.Account(owner)
		if !ok || !account.Provisioned || account.Locked {
			return workspaceruntime.Record{}, fmt.Errorf("runtime account unavailable for %q", owner)
		}
		ownerKey = fmt.Sprintf("%s-%d", account.Username, account.UID)
	}
	expectedHistory := filepath.Join(agent, "sessions", "webchat-private", ownerKey, chat.ID)
	if chat.Mode != cursorstore.ChatModeShared && chat.SessionFile != "" && filepath.Dir(chat.SessionFile) != expectedHistory {
		return workspaceruntime.Record{}, &wsbridge.ChatAdmissionError{Code: "private_continuation_required", Message: "Fork the existing history into a private session before executing."}
	}
	return s.runtimes.Ensure(ctx, workspaceruntime.Request{WorkspaceID: workspace.ID, WorkspaceRoot: workspace.Path, ChatID: chat.ID, Owner: owner, OwnerKey: ownerKey, AgentDir: agent, Mode: string(chat.Mode)})
}

func (s *Server) runtimeForOpen(ctx context.Context, chatID string) (*workspaceruntime.Profile, error) {
	chat, err := s.cursors.GetChat(chatID)
	if err != nil {
		return nil, err
	}
	userID := chat.AccessOwner(s.singleUser())
	if actor, ok := session.SharedActorContextFrom(ctx); ok {
		userID = actor.ID
	}
	if err := s.admitChat(userID, chatID); err != nil {
		return nil, err
	}
	record, err := s.ensureChatRuntime(ctx, chat)
	if err != nil {
		if admission := unsupportedWorkspaceRuntime(err); admission != nil {
			return nil, admission
		}
		return nil, err
	}
	if chat.CWD != record.CWD() {
		if err := s.cursors.BindRuntimeCWD(chatID, chat.CWD, record.CWD()); err != nil {
			return nil, err
		}
	}
	return &record.Profile, nil
}

type privilegedRuntime struct{ s *Server }

func (b privilegedRuntime) Create(ctx context.Context, r workspaceruntime.Record) (workspaceruntime.Identity, error) {
	action := privproto.RuntimeGitCreate
	if r.Reuse != nil {
		action = privproto.RuntimeGitReuse
	}
	return b.call(ctx, r, action)
}

func (b privilegedRuntime) Inspect(ctx context.Context, r workspaceruntime.Record) (workspaceruntime.Identity, error) {
	return b.call(ctx, r, privproto.RuntimeGitInspect)
}

func (b privilegedRuntime) Destroy(ctx context.Context, r workspaceruntime.Record) error {
	_, err := b.call(ctx, r, privproto.RuntimeGitDestroy)
	return err
}

func (b privilegedRuntime) Lifecycle(ctx context.Context, r workspaceruntime.Record, action privproto.RuntimeGitAction, state privproto.RuntimeGitState) (privproto.RuntimeGitState, error) {
	account, ok := b.s.identities.Account(r.Owner)
	if !ok || !account.Provisioned || account.Locked || b.s.supervisor == nil {
		return privproto.RuntimeGitState{}, fmt.Errorf("runtime supervisor/account unavailable")
	}
	var stateArg *privproto.RuntimeGitState
	if action != privproto.RuntimeGitObserve {
		stateArg = &state
	}
	args := b.args(r, action, stateArg)
	return b.s.supervisor.RuntimeGitLifecycle(ctx, args)
}

func (b privilegedRuntime) call(ctx context.Context, r workspaceruntime.Record, action privproto.RuntimeGitAction) (workspaceruntime.Identity, error) {
	account, ok := b.s.identities.Account(r.Owner)
	if !ok || !account.Provisioned || account.Locked || b.s.supervisor == nil {
		return workspaceruntime.Identity{}, fmt.Errorf("runtime supervisor/account unavailable")
	}
	return b.s.supervisor.RuntimeGit(ctx, b.args(r, action, nil))
}

func (b privilegedRuntime) args(r workspaceruntime.Record, action privproto.RuntimeGitAction, state *privproto.RuntimeGitState) privproto.RuntimeGitArgs {
	account, _ := b.s.identities.Account(r.Owner)
	return privproto.RuntimeGitArgs{
		ProvisionRuntimeArgs: privproto.ProvisionRuntimeArgs{
			RuntimeAccount: privproto.RuntimeAccount{Username: account.Username, UID: account.UID, GID: account.GID},
			Path:           r.Profile.WorkspaceRoot,
			ChatID:         r.Profile.ChatID,
			Generation:     r.Profile.Generation,
		},
		WorkspaceID: r.Profile.WorkspaceID,
		Action:      action,
		Identity:    r.Identity,
		Reuse:       r.Reuse,
		State:       state,
	}
}
