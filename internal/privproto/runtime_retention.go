package privproto

import "time"

// Retention actions share the fixed-purpose runtime Git worker. They never
// accept filesystem destinations from the caller.
const (
	RuntimeGitObserve RuntimeGitAction = "observe"
	RuntimeGitRetire  RuntimeGitAction = "retire"
	RuntimeGitRetired RuntimeGitAction = "retired"
	RuntimeGitExpire  RuntimeGitAction = "expire"
)

type RuntimeNamespaceIdentity struct {
	Chat        RuntimeFileIdentity `json:"chat"`
	State       RuntimeFileIdentity `json:"state"`
	Generations RuntimeFileIdentity `json:"generations"`
	History     RuntimeFileIdentity `json:"history"`
}

type RuntimeReuse struct {
	Generation string                   `json:"generation"`
	Operation  string                   `json:"operation"`
	Namespace  RuntimeNamespaceIdentity `json:"namespace"`
}

// RuntimeGitState is an owner-observed snapshot, not a liveness assertion.
// Only the API's guarded stop authorizes a retirement operation.
type RuntimeGitState struct {
	Identity    RuntimeGitIdentity       `json:"identity"`
	Namespace   RuntimeNamespaceIdentity `json:"namespace"`
	Root        RuntimeFileIdentity      `json:"root"`
	Revision    string                   `json:"revision"`
	Artifacts   string                   `json:"artifacts"`
	Bytes       int64                    `json:"bytes"`
	Evidence    bool                     `json:"evidence"`
	Scripts     bool                     `json:"scripts"`
	Clean       bool                     `json:"clean"`
	Reason      string                   `json:"reason"`
	Operation   string                   `json:"operation,omitempty"`
	Phase       string                   `json:"phase,omitempty"`
	RetiredAt   time.Time                `json:"retiredAt,omitempty"`
	RetainUntil time.Time                `json:"retainUntil,omitempty"`
}

func (n RuntimeNamespaceIdentity) Valid() bool {
	return n.Chat.Inode != 0 && n.State.Inode != 0 && n.Generations.Inode != 0 && n.History.Inode != 0
}
