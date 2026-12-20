package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

func (s *Server) projectArtifactRetentionDays(ws cursorstore.Workspace) (int, error) {
	hookRaw, ok, err := s.projectWebchatHookOptions(ws, "artifact-purge")
	if err != nil {
		return 0, err
	}
	if !ok {
		return 0, nil
	}
	var hookOptions struct {
		RetentionPolicy *struct {
			Days *int `json:"days"`
		} `json:"retentionPolicy"`
	}
	if err := json.Unmarshal(hookRaw, &hookOptions); err != nil {
		return 0, errors.New("invalid artifact-purge options")
	}
	if hookOptions.RetentionPolicy == nil {
		return 0, nil
	}
	days := hookOptions.RetentionPolicy.Days
	if days == nil || *days < 0 || *days > projecthooks.MaxArtifactRetentionDays {
		return 0, fmt.Errorf("artifact-purge retention days must be between 0 and %d", projecthooks.MaxArtifactRetentionDays)
	}
	return *days, nil
}

func (s *Server) projectArchiveRetentionDays(ws cursorstore.Workspace) (int, error) {
	hookRaw, ok, err := s.projectWebchatHookOptions(ws, "pre-delete-archive")
	if err != nil {
		return 0, err
	}
	if !ok {
		return projecthooks.DefaultArchiveRetentionDays, nil
	}
	var hookOptions struct {
		RetentionPolicy *struct {
			Days *int `json:"days"`
		} `json:"retentionPolicy"`
	}
	if err := json.Unmarshal(hookRaw, &hookOptions); err != nil {
		return 0, errors.New("invalid pre-delete-archive options")
	}
	if hookOptions.RetentionPolicy == nil || hookOptions.RetentionPolicy.Days == nil {
		return projecthooks.DefaultArchiveRetentionDays, nil
	}
	days := *hookOptions.RetentionPolicy.Days
	if days < 0 || days > projecthooks.MaxArtifactRetentionDays {
		return 0, fmt.Errorf("pre-delete-archive retention days must be between 0 and %d", projecthooks.MaxArtifactRetentionDays)
	}
	return days, nil
}

func (s *Server) projectVectorIndexCleanupOptions(ws cursorstore.Workspace) (projecthooks.VectorIndexCleanupConfig, error) {
	hookRaw, ok, err := s.projectWebchatHookOptions(ws, "vector-index-cleanup")
	if err != nil {
		return projecthooks.VectorIndexCleanupConfig{}, err
	}
	if !ok {
		return projecthooks.VectorIndexCleanupConfig{}, errors.New("vector-index-cleanup requires a vectorIndex configuration")
	}
	var hookOptions struct {
		VectorIndex projecthooks.VectorIndexCleanupConfig `json:"vectorIndex"`
	}
	if err := json.Unmarshal(hookRaw, &hookOptions); err != nil ||
		!projecthooks.ValidVectorIndexCleanupConfig(hookOptions.VectorIndex) {
		return projecthooks.VectorIndexCleanupConfig{}, errors.New("invalid vector-index-cleanup configuration")
	}
	return hookOptions.VectorIndex, nil
}

func (s *Server) projectOrphanReaperContainerCleanup(ws cursorstore.Workspace) (projecthooks.SessionCommandConfig, bool, error) {
	hookRaw, ok, err := s.projectWebchatHookOptions(ws, "orphan-reaper")
	if err != nil || !ok {
		return projecthooks.SessionCommandConfig{}, false, err
	}
	var hookOptions struct {
		ContainerCleanup *projecthooks.SessionCommandConfig `json:"containerCleanup"`
	}
	if err := json.Unmarshal(hookRaw, &hookOptions); err != nil {
		return projecthooks.SessionCommandConfig{}, false, errors.New("invalid orphan-reaper options")
	}
	if hookOptions.ContainerCleanup == nil {
		return projecthooks.SessionCommandConfig{}, false, nil
	}
	if !projecthooks.ValidSessionCommandConfig(*hookOptions.ContainerCleanup) {
		return projecthooks.SessionCommandConfig{}, false, errors.New("invalid orphan-reaper container cleanup configuration")
	}
	return *hookOptions.ContainerCleanup, true, nil
}

func (s *Server) projectCredentialRevokeConfig(ws cursorstore.Workspace) (projecthooks.SessionCommandConfig, bool, error) {
	hookRaw, ok, err := s.projectWebchatHookOptions(ws, "credential-revoke")
	if err != nil || !ok {
		return projecthooks.SessionCommandConfig{}, false, err
	}
	var hookOptions struct {
		TemporaryCredentials *projecthooks.SessionCommandConfig `json:"temporaryCredentials"`
	}
	if err := json.Unmarshal(hookRaw, &hookOptions); err != nil {
		return projecthooks.SessionCommandConfig{}, false, errors.New("invalid credential-revoke options")
	}
	if hookOptions.TemporaryCredentials == nil {
		return projecthooks.SessionCommandConfig{}, false, errors.New("credential-revoke requires temporaryCredentials configuration")
	}
	if !projecthooks.ValidSessionCommandConfig(*hookOptions.TemporaryCredentials) {
		return projecthooks.SessionCommandConfig{}, false, errors.New("invalid credential-revoke command configuration")
	}
	return *hookOptions.TemporaryCredentials, true, nil
}

func (s *Server) projectWebchatHookOptions(ws cursorstore.Workspace, hookID string) (json.RawMessage, bool, error) {
	hookRaw, ok := s.cursors.ProjectHookOptions(ws.ID)[hookID]
	return append(json.RawMessage(nil), hookRaw...), ok, nil
}

func (s *Server) recordChatDeletionAudit(ctx context.Context, workspaceID string, audit projecthooks.SessionDeletionAudit) error {
	if !slices.Contains(s.cursors.ProjectHooks(workspaceID), "deletion-audit") {
		return nil
	}
	ws, err := s.cursors.GetWorkspace(workspaceID)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, projecthooks.SessionDeleteTimeout)
	defer cancel()
	if !s.cfg.MultiUser {
		return projecthooks.RecordSessionDeletionAudit(ctx, ws.Path, audit)
	}
	username, err := s.projectOwnerUsername(workspaceID)
	if err != nil {
		return err
	}
	_, err = s.supervisor.RunProjectHooksAs(ctx, privproto.RunProjectHooksAsArgs{
		Username: username, Path: ws.Path,
		SessionID: audit.SessionID, SessionAction: privproto.ProjectDeletionAudit,
		DeletionAudit: &audit,
	})
	return err
}
