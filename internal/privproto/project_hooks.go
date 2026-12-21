package privproto

import (
	"errors"

	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

type RunProjectHooksAsArgs struct {
	Username         string                                `json:"username"`
	Path             string                                `json:"path"`
	Hooks            []string                              `json:"hooks"`
	WorktreeID       string                                `json:"worktreeId,omitempty"`
	WorktreeAction   ProjectWorktreeAction                 `json:"worktreeAction,omitempty"`
	SessionID        string                                `json:"sessionId,omitempty"`
	SessionAction    ProjectSessionAction                  `json:"sessionAction,omitempty"`
	RetentionDays    int                                   `json:"retentionDays,omitempty"`
	VectorIndex      projecthooks.VectorIndexCleanupConfig `json:"vectorIndex,omitempty"`
	ContainerCleanup projecthooks.SessionCommandConfig     `json:"containerCleanup,omitempty"`
	CredentialRevoke projecthooks.SessionCommandConfig     `json:"credentialRevoke,omitempty"`
	DeletionAudit    *projecthooks.SessionDeletionAudit    `json:"deletionAudit,omitempty"`
}

type ProjectWorktreeAction string

const (
	ProjectWorktreeCreate ProjectWorktreeAction = "create"
	ProjectWorktreeRemove ProjectWorktreeAction = "remove"
	ProjectWorktreeVerify ProjectWorktreeAction = "verify"
)

type ProjectSessionAction string

const (
	ProjectArtifactPurge      ProjectSessionAction = "artifact-purge"
	ProjectMemoryPrune        ProjectSessionAction = "memory-prune"
	ProjectVectorIndexCleanup ProjectSessionAction = "vector-index-cleanup"
	ProjectOrphanReaper       ProjectSessionAction = "orphan-reaper"
	ProjectLeaseCleanup       ProjectSessionAction = "lease-cleanup"
	ProjectCredentialRevoke   ProjectSessionAction = "credential-revoke"
	ProjectReferenceIntegrity ProjectSessionAction = "reference-integrity"
	ProjectPreDeleteArchive   ProjectSessionAction = "pre-delete-archive"
	ProjectDeletionAudit      ProjectSessionAction = "deletion-audit"
)

type ProjectHooksResult = projecthooks.Result

func (a RunProjectHooksAsArgs) Validate() error {
	errs := []error{validateUsername(a.Username), validatePath("path", a.Path)}
	switch {
	case a.WorktreeAction != "":
		if a.SessionID != "" || a.SessionAction != "" || a.RetentionDays != 0 ||
			hasSessionCommandConfig(a.VectorIndex) || hasSessionCommandConfig(a.ContainerCleanup) ||
			hasSessionCommandConfig(a.CredentialRevoke) || a.DeletionAudit != nil ||
			!projecthooks.ValidWorktreeID(a.WorktreeID) || len(a.Hooks) != 0 ||
			!validProjectWorktreeAction(a.WorktreeAction) {
			errs = append(errs, errors.New("invalid project worktree action"))
		}
	case a.SessionAction != "":
		hasVectorIndexConfig := hasSessionCommandConfig(a.VectorIndex)
		hasContainerCleanup := hasSessionCommandConfig(a.ContainerCleanup)
		hasCredentialConfig := hasSessionCommandConfig(a.CredentialRevoke)
		hasDeletionAudit := a.DeletionAudit != nil
		validAction := false
		switch a.SessionAction {
		case ProjectMemoryPrune:
			validAction = a.RetentionDays == 0 && !hasVectorIndexConfig && !hasContainerCleanup && !hasCredentialConfig
		case ProjectLeaseCleanup:
			validAction = a.RetentionDays == 0 && !hasVectorIndexConfig && !hasContainerCleanup && !hasCredentialConfig
		case ProjectArtifactPurge:
			validAction = a.RetentionDays >= 0 && a.RetentionDays <= projecthooks.MaxArtifactRetentionDays &&
				!hasVectorIndexConfig && !hasContainerCleanup && !hasCredentialConfig
		case ProjectVectorIndexCleanup:
			validAction = a.RetentionDays == 0 && projecthooks.ValidVectorIndexCleanupConfig(a.VectorIndex) &&
				!hasContainerCleanup && !hasCredentialConfig
		case ProjectOrphanReaper:
			validAction = a.RetentionDays == 0 && !hasVectorIndexConfig &&
				!hasCredentialConfig && (!hasContainerCleanup || projecthooks.ValidSessionCommandConfig(a.ContainerCleanup))
		case ProjectCredentialRevoke:
			validAction = a.RetentionDays == 0 && !hasVectorIndexConfig && !hasContainerCleanup &&
				hasCredentialConfig && projecthooks.ValidSessionCommandConfig(a.CredentialRevoke)
		case ProjectReferenceIntegrity:
			validAction = a.RetentionDays == 0 && !hasVectorIndexConfig && !hasContainerCleanup &&
				!hasCredentialConfig
		case ProjectPreDeleteArchive:
			validAction = a.RetentionDays >= 0 && a.RetentionDays <= projecthooks.MaxArtifactRetentionDays &&
				!hasVectorIndexConfig && !hasContainerCleanup && !hasCredentialConfig
		case ProjectDeletionAudit:
			validAction = a.RetentionDays == 0 && !hasVectorIndexConfig && !hasContainerCleanup &&
				!hasCredentialConfig && a.DeletionAudit != nil &&
				a.DeletionAudit.SessionID == a.SessionID &&
				projecthooks.ValidateSessionDeletionAudit(*a.DeletionAudit) == nil
		}
		if a.SessionAction != ProjectDeletionAudit && hasDeletionAudit {
			validAction = false
		}
		if a.WorktreeID != "" || a.WorktreeAction != "" || !validAction ||
			!projecthooks.ValidWorktreeID(a.SessionID) || len(a.Hooks) != 0 {
			errs = append(errs, errors.New("invalid project session action"))
		}
	default:
		if a.WorktreeID != "" || a.SessionID != "" || a.RetentionDays != 0 ||
			hasSessionCommandConfig(a.VectorIndex) || hasSessionCommandConfig(a.ContainerCleanup) ||
			hasSessionCommandConfig(a.CredentialRevoke) || a.DeletionAudit != nil ||
			!projecthooks.ValidSelection(a.Hooks) {
			errs = append(errs, errors.New("invalid project hook selection"))
		}
	}
	return errors.Join(errs...)
}

func hasSessionCommandConfig(config projecthooks.SessionCommandConfig) bool {
	return config.Command != "" || len(config.Args) > 0 || config.TimeoutMs != 0
}

func validProjectWorktreeAction(action ProjectWorktreeAction) bool {
	return action == ProjectWorktreeCreate || action == ProjectWorktreeRemove || action == ProjectWorktreeVerify
}
