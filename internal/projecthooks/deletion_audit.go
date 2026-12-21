package projecthooks

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"
)

const (
	maxDeletionAuditHooks   = 16
	maxDeletionAuditEffects = 32
	maxDeletionAuditText    = 512
)

var deletionAuditDirectory = []string{".omo", "webchat", "deletion-audit"}

type DeletionResourceEffect struct {
	Resource      string `json:"resource"`
	Status        string `json:"status"`
	Reason        string `json:"reason,omitempty"`
	Count         *int   `json:"count,omitempty"`
	RetentionDays *int   `json:"retentionDays,omitempty"`
}

type DeletionHookOutcome struct {
	HookID  string                   `json:"hookId"`
	Status  string                   `json:"status"`
	Reason  string                   `json:"reason,omitempty"`
	Effects []DeletionResourceEffect `json:"effects,omitempty"`
}

type SessionDeletionAudit struct {
	Version     int                   `json:"version"`
	SessionID   string                `json:"sessionId"`
	WorkspaceID string                `json:"workspaceId"`
	Outcome     string                `json:"outcome"`
	Hooks       []DeletionHookOutcome `json:"hooks"`
	RecordedAt  time.Time             `json:"recordedAt"`
}

func RecordSessionDeletionAudit(ctx context.Context, projectPath string, audit SessionDeletionAudit) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := ValidateSessionDeletionAudit(audit); err != nil {
		return err
	}
	audit.Version = 1
	if audit.RecordedAt.IsZero() {
		audit.RecordedAt = time.Now()
	}
	projectRoot, err := os.OpenRoot(projectPath)
	if err != nil {
		return fmt.Errorf("open project root for deletion audit: %w", err)
	}
	defer projectRoot.Close()
	state, err := openArtifactDirectory(projectRoot, deletionAuditDirectory, true)
	if err != nil {
		return err
	}
	defer state.Close()
	content, err := json.MarshalIndent(audit, "", "  ")
	if err != nil {
		return fmt.Errorf("encode session deletion audit: %w", err)
	}
	if len(content) > 128*1024 {
		return errors.New("session deletion audit exceeds size limit")
	}
	return writeRootFileAtomic(state, audit.SessionID+".json", content, 0o600)
}

func ValidateSessionDeletionAudit(audit SessionDeletionAudit) error {
	if !ValidWorktreeID(audit.SessionID) || audit.WorkspaceID == "" || len(audit.WorkspaceID) > 128 {
		return errors.New("invalid session deletion audit identity")
	}
	if audit.Outcome != "pending" && audit.Outcome != "deleted" &&
		audit.Outcome != "blocked" && audit.Outcome != "stop_failed" && audit.Outcome != "delete_failed" {
		return errors.New("invalid session deletion audit outcome")
	}
	if len(audit.Hooks) > maxDeletionAuditHooks {
		return errors.New("session deletion audit hook limit exceeded")
	}
	knownHooks := make(map[string]bool)
	for _, hook := range Definitions() {
		if hook.Event == EventSessionDelete {
			knownHooks[hook.ID] = true
		}
	}
	for _, hook := range audit.Hooks {
		if !knownHooks[hook.HookID] || hook.Status != "completed" && hook.Status != "skipped" &&
			hook.Status != "failed" && hook.Status != "blocked" {
			return errors.New("invalid session deletion audit hook outcome")
		}
		if len(hook.Reason) > maxDeletionAuditText || strings.ContainsAny(hook.Reason, "\r\n\x00") {
			return errors.New("invalid session deletion audit reason")
		}
		if len(hook.Effects) > maxDeletionAuditEffects {
			return errors.New("session deletion audit effect limit exceeded")
		}
		for _, effect := range hook.Effects {
			if effect.Resource == "" || len(effect.Resource) > maxDeletionAuditText ||
				strings.ContainsAny(effect.Resource, "\r\n\x00") ||
				effect.Status != "removed" && effect.Status != "retained" && effect.Status != "protected" &&
					effect.Status != "completed" && effect.Status != "skipped" && effect.Status != "failed" {
				return errors.New("invalid session deletion audit resource effect")
			}
			if effect.RetentionDays != nil &&
				(*effect.RetentionDays < 0 || *effect.RetentionDays > MaxArtifactRetentionDays) {
				return errors.New("invalid session deletion audit retention")
			}
			if effect.Count != nil && *effect.Count < 0 {
				return errors.New("invalid session deletion audit resource count")
			}
			if len(effect.Reason) > maxDeletionAuditText || strings.ContainsAny(effect.Reason, "\r\n\x00") {
				return errors.New("invalid session deletion audit effect reason")
			}
		}
	}
	return nil
}
