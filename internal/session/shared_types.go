package session

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

const (
	maxSharedCheckpointBytes    = 15_000_000
	maxSharedCheckpointMessages = 1000
	maxSharedMediaCount         = 8
	maxSharedMediaDataBytes     = 2_500_000
)

// Shared execution domain: every admitted shared action executes on its own
// actor's engine. The controller is the single actor whose route may execute;
// authority (actor plus account generation) is captured at admission and never
// rewritten by a later participant.

var (
	// ErrSharedNoController reports a shared chat whose executing actor has
	// not been established yet; there is never an owner/creator fallback.
	ErrSharedNoController = errors.New("shared: no controller established")
	// ErrSharedNotController reports an action or publication attempted by an
	// actor that does not hold the controller identity at the current epoch.
	ErrSharedNotController = errors.New("shared: caller is not the controller")
	// ErrSharedStaleEpoch reports a live control fenced by a completed
	// controller transfer.
	ErrSharedStaleEpoch = errors.New("shared: stale controller epoch")
	// ErrSharedNotQuiescent reports a blocked controller transfer: the cause
	// names the authoritative busy evidence (active turn, pending approval,
	// native queue, uncertain send/open or unfinished descendant).
	ErrSharedNotQuiescent = errors.New("shared: route is not quiescent")
	// ErrSharedQuarantined reports a record with missing actor identity or
	// account generation: it stays quarantined and is never attributed to the
	// current controller.
	ErrSharedQuarantined = errors.New("shared: record is quarantined without actor identity")
	// ErrSharedCheckpointConflict reports a replayed import whose mapping
	// disagrees with the recorded revision hash.
	ErrSharedCheckpointConflict = errors.New("shared: checkpoint revision conflict")
	ErrSharedCheckpointTooLarge = errors.New("shared: checkpoint exceeds the import size limit")
	ErrSharedMediaInvalid       = errors.New("shared: image media exceeds the import contract")
)

// SharedActor is the authority captured at admission: the authenticated user
// and the generation of the OS account their engine runs as. A replaced
// account generation is a different authority.
type SharedActor struct {
	ID         string `json:"id"`
	Generation string `json:"generation"`
}

// quarantined reports records that predate actor/generation capture.
func (a SharedActor) quarantined() bool { return a.ID == "" || a.Generation == "" }

// SharedController names the actor allowed to execute at one epoch.
type SharedController struct {
	Actor SharedActor `json:"actor"`
	Epoch uint64      `json:"epoch"`
}

// SharedMessage is one attributed message or completed tool exchange of the published shared
// conversation. Only these fields may leave or enter a native session: no
// native headers, launch/auth/runtime metadata, task handles, pending
// commands or private filesystem capabilities.
type SharedMessage struct {
	Actor string        `json:"actor"`
	Role  string        `json:"role"`
	Text  string        `json:"text"`
	Media []SharedMedia `json:"media,omitempty"`
}

// SharedMedia is an explicitly shared image payload, never a native file path.
type SharedMedia struct {
	Data     string `json:"data"`
	MimeType string `json:"mimeType"`
}

func validateSharedMedia(media []SharedMedia) error {
	if len(media) > maxSharedMediaCount {
		return ErrSharedMediaInvalid
	}
	for _, image := range media {
		if len(image.Data) == 0 || len(image.Data) > maxSharedMediaDataBytes ||
			len(image.MimeType) == 0 || len(image.MimeType) > 128 || !strings.HasPrefix(image.MimeType, "image/") {
			return ErrSharedMediaInvalid
		}
	}
	return nil
}

// SharedRevision is one immutable published revision of the server-owned
// shared projection, identified by revision number and content hash.
type SharedRevision struct {
	Revision int             `json:"revision"`
	Actor    string          `json:"actor"`
	Messages []SharedMessage `json:"messages"`
	Hash     string          `json:"hash"`
}

func (r SharedRevision) hash() string {
	digest := sha256.Sum256([]byte(sharedRevisionPreimage(r.Revision, r.Actor, r.Messages)))
	return hex.EncodeToString(digest[:])
}

func sharedRevisionPreimage(revision int, actor string, messages []SharedMessage) string {
	canonical, _ := json.Marshal(struct {
		Revision int             `json:"revision"`
		Actor    string          `json:"actor"`
		Messages []SharedMessage `json:"messages"`
	}{revision, actor, messages})
	return string(canonical)
}

func sharedCheckpointSize(chatID string, revision int, messages []SharedMessage) (int, error) {
	payload, err := json.Marshal(struct {
		ChatID   string          `json:"chatId"`
		Revision int             `json:"revision"`
		Messages []SharedMessage `json:"messages"`
	}{chatID, revision, messages})
	if err != nil {
		return 0, fmt.Errorf("shared: encoding checkpoint: %w", err)
	}
	return len(payload), nil
}

// SharedBinding is one actor's native identity inside a shared chat: their
// own native session UUID and path, the account generation it belongs to, the
// shared revision their native history has imported, and how far the native
// tail has been published back into the shared projection.
type SharedBinding struct {
	SessionID         string `json:"sessionId,omitempty"`
	SessionFile       string `json:"sessionFile,omitempty"`
	Generation        string `json:"generation,omitempty"`
	AppliedRevision   int    `json:"appliedRevision"`
	PublishedMessages int    `json:"publishedMessages"`
}

// sharedChatState is the persisted per-chat shared execution record.
type sharedChatState struct {
	Controller SharedController          `json:"controller"`
	Revision   int                       `json:"revision"`
	Bindings   map[string]*SharedBinding `json:"bindings,omitempty"`
	Revisions  []SharedRevision          `json:"revisions,omitempty"`
	Actions    []*SharedAction           `json:"actions,omitempty"`
}

func (c *sharedChatState) binding(actor SharedActor) (*SharedBinding, error) {
	if actor.quarantined() {
		return nil, ErrSharedQuarantined
	}
	existing := c.Bindings[actor.ID]
	if existing == nil {
		existing = &SharedBinding{}
		if c.Bindings == nil {
			c.Bindings = make(map[string]*SharedBinding)
		}
		c.Bindings[actor.ID] = existing
	}
	if existing.Generation != "" && existing.Generation != actor.Generation {
		// The account generation under this actor was replaced: the previous
		// native identity belongs to the dead generation and is never reused.
		*existing = SharedBinding{}
	}
	existing.Generation = actor.Generation
	return existing, nil
}

func (c *sharedChatState) requireController(actor SharedActor, epoch uint64) error {
	if actor.quarantined() {
		return ErrSharedQuarantined
	}
	if c.Controller.Actor != actor {
		return fmt.Errorf("%w: controller is %s", ErrSharedNotController, c.Controller.Actor.ID)
	}
	if c.Controller.Epoch != epoch {
		return fmt.Errorf("%w: current epoch is %d", ErrSharedStaleEpoch, c.Controller.Epoch)
	}
	return nil
}
