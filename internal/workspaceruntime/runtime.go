// Package workspaceruntime owns registered primary Git generations. Registration
// is durable before filesystem use; interrupted or changed generations are retained.
package workspaceruntime

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"regexp"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

var (
	ErrIdentityChanged = errors.New("workspace runtime identity changed; retained work requires review")
	ErrRetained        = errors.New("workspace runtime preparation is incomplete; retained work requires review")
	ErrInvalid         = errors.New("invalid workspace runtime")
	ErrUnsupported     = errors.New("private workspace runtime is unsupported on this platform")
)

type CapabilityError struct{ Code string }

func (e *CapabilityError) Error() string {
	switch e.Code {
	case "shared_checkpoint_required":
		return e.Code + ": shared execution requires actor-owned checkpoint support; create an isolated chat instead"
	default:
		return e.Code + ": install the webchat managed engine with workspace_runtime_v1 support before opening this chat"
	}
}

// Profile is the sealed workspace_runtime_v1 wire contract, not a user option.
// Its value is copied into each open, so concurrent sessions cannot mutate it.
type Profile struct {
	Version           int    `json:"version"`
	WorkspaceID       string `json:"workspaceId"`
	WorkspaceRoot     string `json:"workspaceRoot"`
	ChatID            string `json:"chatId"`
	Generation        string `json:"generation"`
	ArtifactRoot      string `json:"artifactRoot"`
	TaskStateRoot     string `json:"taskStateRoot"`
	DurableSessionDir string `json:"durableSessionDir"`
	Mode              string `json:"mode"`
}

func (p Profile) CWD() string {
	if p.Mode == "shared" {
		return p.WorkspaceRoot
	}
	return filepath.Join(p.ArtifactRoot, "worktrees", "primary")
}

type Request struct {
	WorkspaceID   string
	WorkspaceRoot string
	ChatID        string
	Owner         string
	OwnerKey      string
	AgentDir      string
	Mode          string
}

type (
	FileIdentity = privproto.RuntimeFileIdentity
	Identity     = privproto.RuntimeGitIdentity
	Status       string
)

const (
	Preparing Status = "preparing"
	Ready     Status = "ready"
	Failed    Status = "failed"
)

type Record struct {
	Profile   Profile                 `json:"profile"`
	Owner     string                  `json:"owner"`
	OwnerKey  string                  `json:"ownerKey"`
	AgentDir  string                  `json:"agentDir"`
	Backend   string                  `json:"backend"`
	Status    Status                  `json:"status"`
	Identity  Identity                `json:"identity"`
	Failure   string                  `json:"failure,omitempty"`
	CreatedAt time.Time               `json:"createdAt,omitempty"`
	UpdatedAt time.Time               `json:"updatedAt,omitempty"`
	Reuse     *privproto.RuntimeReuse `json:"reuse,omitempty"`
	Outcome   string                  `json:"outcome,omitempty"`
	OutcomeAt time.Time               `json:"outcomeAt,omitempty"`
}

func (r Record) CWD() string { return r.Profile.CWD() }

type RetainedWork struct {
	Record         Record    `json:"record"`
	Revision       string    `json:"revision"`
	Eligible       bool      `json:"eligible"`
	CleanupSafe    bool      `json:"cleanupSafe"`
	Active         bool      `json:"active"`
	Reason         string    `json:"reason"`
	ReviewEligible bool      `json:"reviewEligible"`
	RetainUntil    time.Time `json:"retainUntil,omitempty"`
	ReviewAfter    time.Time `json:"reviewAfter,omitempty"`
	Retired        bool      `json:"retired"`
	Bytes          int64     `json:"bytes"`
}

type Backend interface {
	Create(context.Context, Record) (Identity, error)
	Inspect(context.Context, Record) (Identity, error)
	Destroy(context.Context, Record) error
	Lifecycle(context.Context, Record, privproto.RuntimeGitAction, privproto.RuntimeGitState) (privproto.RuntimeGitState, error)
}

var identifier = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$`)

func (r Request) validate() error {
	for _, id := range []string{r.WorkspaceID, r.ChatID, r.OwnerKey} {
		if !identifier.MatchString(id) {
			return fmt.Errorf("%w: invalid identifier", ErrInvalid)
		}
	}
	if r.Owner == "" {
		return fmt.Errorf("%w: owner required", ErrInvalid)
	}
	for _, path := range []string{r.WorkspaceRoot, r.AgentDir} {
		if !filepath.IsAbs(path) || filepath.Clean(path) != path {
			return fmt.Errorf("%w: noncanonical path %s", ErrInvalid, path)
		}
	}
	return nil
}

func (r Record) Validate() error {
	req := Request{WorkspaceID: r.Profile.WorkspaceID, WorkspaceRoot: r.Profile.WorkspaceRoot, ChatID: r.Profile.ChatID, Owner: r.Owner, OwnerKey: r.OwnerKey, AgentDir: r.AgentDir}
	if err := req.validate(); err != nil {
		return err
	}
	p := r.Profile
	root := filepath.Join(p.WorkspaceRoot, ".omo", "webchat-runtime", "v1", r.OwnerKey, p.ChatID)
	if p.Version != 1 || (p.Mode != "isolated" && p.Mode != "shared") || !identifier.MatchString(p.Generation) || p.TaskStateRoot != filepath.Join(root, "state") || p.ArtifactRoot != filepath.Join(root, "generations", p.Generation) || p.DurableSessionDir != filepath.Join(r.AgentDir, "sessions", "webchat-private", r.OwnerKey, p.ChatID) || r.Backend != "git-worktree-v1" {
		return ErrInvalid
	}
	if (!r.CreatedAt.IsZero() && !r.UpdatedAt.IsZero() && r.UpdatedAt.Before(r.CreatedAt)) ||
		(r.Outcome == "" && !r.OutcomeAt.IsZero()) ||
		(r.Outcome != "" && ((r.Outcome != "failed" && r.Outcome != "abandoned") || r.OutcomeAt.IsZero())) {
		return ErrInvalid
	}
	if r.Reuse != nil && (!identifier.MatchString(r.Reuse.Generation) || r.Reuse.Generation == p.Generation ||
		!identifier.MatchString(r.Reuse.Operation) || !r.Reuse.Namespace.Valid()) {
		return ErrInvalid
	}
	return nil
}
