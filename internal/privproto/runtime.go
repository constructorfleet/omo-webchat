package privproto

import (
	"errors"
	"fmt"
	"regexp"
)

const OpProvisionRuntime Op = "provision-runtime"

// RuntimeAccount binds a managed account allocation, not a recyclable name.
// The identity store never reuses allocated UID/GID values, including tombstones.
type RuntimeAccount struct {
	Username string `json:"username"`
	UID      int    `json:"uid"`
	GID      int    `json:"gid"`
}

// ProvisionRuntimeArgs reserves project/history containers before ACL replay.
// ChatID and Generation together also provision session roots. Even explicitly
// shared chats have private artifacts; execution mode is not an ACL choice.
type ProvisionRuntimeArgs struct {
	RuntimeAccount
	Path       string `json:"path,omitempty"`
	ChatID     string `json:"chatId,omitempty"`
	Generation string `json:"generation,omitempty"`
}

var runtimeID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`)

func (a ProvisionRuntimeArgs) Validate() error {
	var errs []error
	if a.Path != "" {
		errs = append(errs, validatePath("path", a.Path))
	}
	if a.Username != "" {
		errs = append(errs, validateUsername(a.Username), validateID("uid", a.UID), validateID("gid", a.GID))
	} else if a.UID != 0 || a.GID != 0 || a.Path == "" {
		errs = append(errs, fmt.Errorf("%w: runtime account required", ErrRejected))
	}
	if a.ChatID != "" || a.Generation != "" {
		if a.Path == "" || a.Username == "" || !runtimeID.MatchString(a.ChatID) || !runtimeID.MatchString(a.Generation) {
			errs = append(errs, fmt.Errorf("%w: invalid runtime session identity", ErrRejected))
		}
	}
	return errors.Join(errs...)
}

type ProvisionRuntimeResult struct {
	OwnerKey     string `json:"ownerKey,omitempty"`
	ArtifactRoot string `json:"artifactRoot,omitempty"`
	StateRoot    string `json:"stateRoot,omitempty"`
	SessionDir   string `json:"sessionDir,omitempty"`
}
