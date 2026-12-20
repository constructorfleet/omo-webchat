package omorpc

import (
	"context"
	"fmt"
	"slices"
)

// RuntimeIdentity is emitted by the rebuilt engine from compile-time constants,
// not its launch environment or mutable installation manifest.
type RuntimeIdentity struct {
	ArtifactID     string `json:"artifactId"`
	ProfileVersion int    `json:"profileVersion"`
	OmoVersion     string `json:"omoVersion"`
	OmoSource      string `json:"omoSource"`
	SenpiVersion   string `json:"senpiVersion"`
	SenpiSource    string `json:"senpiSource"`
}

// RuntimeContract binds a selected installation to the embedded release policy.
// Its fields are private so callers cannot manufacture an approved selection.
type RuntimeContract struct {
	root           string
	manifestDigest string
	identity       RuntimeIdentity
	files          map[string]sealedRuntimeFile
}

type sealedRuntimeFile struct {
	SHA256 string `json:"sha256"`
	Mode   uint32 `json:"mode"`
	Link   string `json:"link,omitempty"`
}

// ErrRuntimeContract reports a refusal before connection publication or launch.
type ErrRuntimeContract struct {
	Reason string
	Path   string
	Cause  error
}

func (e *ErrRuntimeContract) Error() string {
	if e.Cause != nil {
		return fmt.Sprintf("omorpc: runtime contract: %s: %s: %v", e.Reason, e.Path, e.Cause)
	}
	return "omorpc: runtime contract: " + e.Reason + ": " + e.Path
}
func (e *ErrRuntimeContract) Unwrap() error { return e.Cause }

func (r *RuntimeContract) validate(ctx context.Context, info ProtocolInfo) error {
	missing := []string{}
	for _, capability := range []string{capMultiSession, capExtensionEvents, "workspace_runtime_v1"} {
		if !slices.Contains(info.Capabilities, capability) {
			missing = append(missing, capability)
		}
	}
	if info.ProtocolVersion != requiredProtocolVersion || len(missing) > 0 {
		return &ErrIncompatibleDaemon{ProtocolVersion: info.ProtocolVersion, MissingCapabilities: missing}
	}
	if info.RuntimeIdentity == nil || *info.RuntimeIdentity != r.identity {
		return &ErrRuntimeContract{Reason: "loaded_runtime_mismatch", Path: r.root}
	}
	return r.verify(ctx)
}
