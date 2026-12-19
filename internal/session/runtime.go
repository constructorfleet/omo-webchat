package session

import (
	"context"
	"fmt"
	"path/filepath"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func (m *Manager) runtimeCommand(ctx context.Context, chatID string, command omorpc.OpenSession) (omorpc.OpenSession, error) {
	if m.cfg.RuntimeFor == nil {
		return command, nil
	}
	profile, err := m.cfg.RuntimeFor(ctx, chatID)
	if err != nil {
		return command, err
	}
	if profile == nil {
		return command, workspaceruntime.ErrInvalid
	}
	info := m.engineForChat(chatID).ProtocolInfo()
	if info == nil || !slices.Contains(info.Capabilities, "workspace_runtime_v1") {
		return command, &workspaceruntime.CapabilityError{Code: "workspace_runtime_required"}
	}
	if _, shared := SharedActorContextFrom(ctx); shared && !slices.Contains(info.Capabilities, "shared_checkpoint_v1") {
		return command, &workspaceruntime.CapabilityError{Code: "shared_checkpoint_required"}
	}
	frozen := *profile
	command.WorkspaceRuntime = &frozen
	command.CWD = frozen.CWD()
	if command.SessionPath != "" && (filepath.Dir(command.SessionPath) != frozen.DurableSessionDir || filepath.Clean(command.SessionPath) != command.SessionPath) {
		return command, fmt.Errorf("%w: private continuation requires an explicit history fork", workspaceruntime.ErrInvalid)
	}
	return command, nil
}

func validateRuntimeReply(command omorpc.OpenSession, data omorpc.OpenSessionData) error {
	if command.WorkspaceRuntime == nil {
		return nil
	}
	if data.WorkspaceRuntime == nil || *data.WorkspaceRuntime != *command.WorkspaceRuntime || filepath.Dir(data.State.SessionFile) != command.WorkspaceRuntime.DurableSessionDir {
		return fmt.Errorf("%w: engine did not honor the registered workspaceRuntime profile", workspaceruntime.ErrInvalid)
	}
	return nil
}
