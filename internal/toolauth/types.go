package toolauth

import (
	"context"
	"fmt"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

type ToolID string
type MethodID string
type FlowID string

type FieldKind string

const (
	FieldText            FieldKind = "text"
	FieldURL             FieldKind = "url"
	FieldSecret          FieldKind = "secret"
	FieldSecretMultiline FieldKind = "secret-multiline"
	FieldSelect          FieldKind = "select"
	FieldSSHKey          FieldKind = "ssh-key"
)

type Interaction string

const (
	InteractionOneShot     Interaction = "one-shot"
	InteractionInteractive Interaction = "interactive"
)

type FieldSpec struct {
	Name     string    `json:"name"`
	Kind     FieldKind `json:"kind"`
	Required bool      `json:"required"`
	MaxBytes int       `json:"maxBytes"`
	Pattern  string    `json:"pattern,omitempty"`
	Options  []string  `json:"options,omitempty"`
	Default  string    `json:"default,omitempty"`
}

type MethodDescriptor struct {
	ID          MethodID    `json:"id"`
	Interaction Interaction `json:"interaction"`
	Fields      []FieldSpec `json:"fields"`
	Multi       bool        `json:"multi"`
}

type ToolDescriptor struct {
	ID        ToolID             `json:"id"`
	Available bool               `json:"available"`
	Binary    string             `json:"-"`
	Methods   []MethodDescriptor `json:"methods"`
}

type Value struct {
	raw    string
	secret bool
}

func NewValue(raw string, secret bool) Value {
	return Value{raw: raw, secret: secret}
}

func (value Value) Reveal() string { return value.raw }

func (value Value) String() string {
	if value.secret {
		return "[redacted]"
	}
	return value.raw
}

func (value Value) GoString() string { return value.String() }

func (value Value) MarshalJSON() ([]byte, error) {
	return nil, fmt.Errorf("%w: toolauth values cannot be serialized", ErrInvalid)
}

type Fields map[string]Value

type Subject struct {
	UserID  string
	Account identity.Account
}

type Identity struct {
	Key        string            `json:"key"`
	Method     MethodID          `json:"method"`
	Attributes map[string]string `json:"attributes"`
	ExpiresAt  *time.Time        `json:"expiresAt,omitempty"`
}

type State struct {
	Tool       ToolID     `json:"tool"`
	Identities []Identity `json:"identities"`
}

type CatalogEntry struct {
	Descriptor ToolDescriptor `json:"descriptor"`
	State      State          `json:"state"`
}

type StepKind string

const (
	StepRedirect StepKind = "redirect"
	StepDevice   StepKind = "device"
	StepPrompt   StepKind = "prompt"
	StepDone     StepKind = "done"
	StepFailed   StepKind = "failed"
)

type Step struct {
	Kind        StepKind    `json:"kind"`
	URL         string      `json:"url,omitempty"`
	UserCode    string      `json:"userCode,omitempty"`
	Fields      []FieldSpec `json:"fields,omitempty"`
	Error       string      `json:"error,omitempty"`
	PollAfterMs int         `json:"pollAfterMs"`
	ExpiresAt   time.Time   `json:"expiresAt"`
}

type Adapter interface {
	Descriptor() ToolDescriptor
	Status(context.Context, Subject) (State, error)
	Remove(context.Context, Subject, string) (State, error)
}

type OneShot interface {
	Submit(context.Context, Subject, MethodID, Fields) (State, error)
}

type Interactive interface {
	Begin(context.Context, Subject, MethodID, Fields) (Flow, error)
}

type Flow interface {
	Step() Step
	Resume(context.Context, Fields) error
	Cancel(context.Context) error
	Done() <-chan struct{}
}
