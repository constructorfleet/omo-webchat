package privproto

import (
	"errors"
	"testing"
)

func Test_DecodeArgs_accepts_scoped_project_worktree_actions(t *testing.T) {
	for _, action := range []string{"create", "remove", "verify"} {
		rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","worktreeId":"chat-0123456789abcdef0123456789abcdef","worktreeAction":"` + action + `"}`)
		if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
			t.Errorf("DecodeArgs(project worktree %s) = %v", action, err)
		}
	}
}

func Test_DecodeArgs_rejects_unscoped_project_worktree_actions(t *testing.T) {
	for name, rawArgs := range map[string]string{
		"unknown action":    `{"username":"omo-u-abcdefghij","path":"/projects/app","worktreeId":"chat-0123456789abcdef0123456789abcdef","worktreeAction":"execute"}`,
		"path-like id":      `{"username":"omo-u-abcdefghij","path":"/projects/app","worktreeId":"../outside","worktreeAction":"create"}`,
		"id without action": `{"username":"omo-u-abcdefghij","path":"/projects/app","worktreeId":"chat-0123456789abcdef0123456789abcdef"}`,
		"hooks with action": `{"username":"omo-u-abcdefghij","path":"/projects/app","hooks":["uncommittedChanges"],"worktreeId":"chat-0123456789abcdef0123456789abcdef","worktreeAction":"create"}`,
		"hooks with verify": `{"username":"omo-u-abcdefghij","path":"/projects/app","hooks":["uncommittedChanges"],"worktreeId":"chat-0123456789abcdef0123456789abcdef","worktreeAction":"verify"}`,
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := DecodeArgs[RunProjectHooksAsArgs](raw(rawArgs)); !errors.Is(err, ErrRejected) {
				t.Fatalf("DecodeArgs() error = %v, want ErrRejected", err)
			}
		})
	}
}

func Test_DecodeArgs_accepts_scoped_project_artifact_purge_actions(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"artifact-purge","retentionDays":30}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
		t.Fatalf("DecodeArgs(project artifact purge) = %v", err)
	}
}

func Test_DecodeArgs_rejects_unscoped_or_invalid_project_artifact_purge_actions(t *testing.T) {
	for name, rawArgs := range map[string]string{
		"unknown action":      `{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"purge-all"}`,
		"path-like id":        `{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"../outside","sessionAction":"artifact-purge"}`,
		"negative retention":  `{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"artifact-purge","retentionDays":-1}`,
		"excessive retention": `{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"artifact-purge","retentionDays":3651}`,
		"hooks with action":   `{"username":"omo-u-abcdefghij","path":"/projects/app","hooks":["uncommittedChanges"],"sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"artifact-purge"}`,
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := DecodeArgs[RunProjectHooksAsArgs](raw(rawArgs)); !errors.Is(err, ErrRejected) {
				t.Fatalf("DecodeArgs() error = %v, want ErrRejected", err)
			}
		})
	}
}

func Test_DecodeArgs_accepts_scoped_project_memory_prune_actions(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"memory-prune"}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
		t.Fatalf("DecodeArgs(project memory prune) = %v", err)
	}
}

func Test_DecodeArgs_rejects_memory_prune_retention_and_mixed_actions(t *testing.T) {
	for name, rawArgs := range map[string]string{
		"retention days":  `{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"memory-prune","retentionDays":1}`,
		"worktree action": `{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"memory-prune","worktreeAction":"remove","worktreeId":"chat-0123456789abcdef0123456789abcdef"}`,
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := DecodeArgs[RunProjectHooksAsArgs](raw(rawArgs)); !errors.Is(err, ErrRejected) {
				t.Fatalf("DecodeArgs() error = %v, want ErrRejected", err)
			}
		})
	}
}

func Test_DecodeArgs_accepts_scoped_vector_index_cleanup_actions(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"vector-index-cleanup","vectorIndex":{"command":"vector-index-cli","args":["delete-session","{sessionId}"],"timeoutMs":30000}}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
		t.Fatalf("DecodeArgs(project vector index cleanup) = %v", err)
	}
}

func Test_DecodeArgs_rejects_unscoped_vector_index_cleanup_commands(t *testing.T) {
	for name, rawArgs := range map[string]string{
		"missing session argument": `{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"vector-index-cleanup","vectorIndex":{"command":"vector-index-cli","args":["delete-all"]}}`,
		"shell command":            `{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"vector-index-cleanup","vectorIndex":{"command":"sh -c rm","args":["delete","{sessionId}"]}}`,
		"config on another action": `{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"memory-prune","vectorIndex":{"command":"vector-index-cli","args":["delete","{sessionId}"]}}`,
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := DecodeArgs[RunProjectHooksAsArgs](raw(rawArgs)); !errors.Is(err, ErrRejected) {
				t.Fatalf("DecodeArgs() error = %v, want ErrRejected", err)
			}
		})
	}
}

func Test_DecodeArgs_accepts_scoped_orphan_reaper_actions(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"orphan-reaper","containerCleanup":{"command":"container-cli","args":["stop-session","{sessionId}"]}}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
		t.Fatalf("DecodeArgs(project orphan reaper) = %v", err)
	}
}

func Test_DecodeArgs_rejects_unscoped_orphan_container_cleanup(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"orphan-reaper","containerCleanup":{"command":"container-cli","args":["delete-all"]}}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); !errors.Is(err, ErrRejected) {
		t.Fatalf("DecodeArgs() error = %v, want ErrRejected", err)
	}
}
func Test_DecodeArgs_accepts_scoped_lease_cleanup_actions(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"lease-cleanup"}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
		t.Fatalf("DecodeArgs(project lease cleanup) = %v", err)
	}
}

func Test_DecodeArgs_accepts_scoped_reference_integrity_actions(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"reference-integrity"}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
		t.Fatalf("DecodeArgs(reference integrity) = %v", err)
	}
}

func Test_DecodeArgs_accepts_scoped_pre_delete_archive_actions(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"pre-delete-archive","retentionDays":30}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
		t.Fatalf("DecodeArgs(pre-delete archive) = %v", err)
	}
}

func Test_DecodeArgs_accepts_scoped_session_deletion_audit(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"deletion-audit","deletionAudit":{"sessionId":"chat-0123456789abcdef0123456789abcdef","workspaceId":"ws-audit","outcome":"deleted","hooks":[]}}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
		t.Fatalf("DecodeArgs(deletion audit) = %v", err)
	}
}

func Test_DecodeArgs_accepts_scoped_temporary_credential_revoke(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"credential-revoke","credentialRevoke":{"command":"credential-cli","args":["revoke-session","{sessionId}"]}}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); err != nil {
		t.Fatalf("DecodeArgs(credential revoke) = %v", err)
	}
}

func Test_DecodeArgs_rejects_unscoped_temporary_credential_revoke(t *testing.T) {
	rawArgs := raw(`{"username":"omo-u-abcdefghij","path":"/projects/app","sessionId":"chat-0123456789abcdef0123456789abcdef","sessionAction":"credential-revoke","credentialRevoke":{"command":"credential-cli","args":["revoke-all"]}}`)
	if _, err := DecodeArgs[RunProjectHooksAsArgs](rawArgs); !errors.Is(err, ErrRejected) {
		t.Fatalf("DecodeArgs() error = %v, want ErrRejected", err)
	}
}
