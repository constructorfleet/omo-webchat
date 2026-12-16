package session

import (
	"errors"
	"fmt"
	"slices"
)

var (
	// ErrSharedRevoked reports queued authority cancelled by revocation or by
	// an account generation replacement. It never dispatches.
	ErrSharedRevoked = errors.New("shared: queued authority was revoked")
	// ErrSharedRequestConflict reports one actor reusing a request ID for a
	// different prompt: a client error, not a duplicate delivery.
	ErrSharedRequestConflict = errors.New("shared: request id reused for a different action")
	// ErrSharedActionInFlight reports a request that has already left the
	// queue and must not be dispatched a second time.
	ErrSharedActionInFlight = errors.New("shared: request is already in flight")
	// ErrSharedActionUncertain reports a request with unknown delivery status.
	ErrSharedActionUncertain = errors.New("shared: request outcome is uncertain")
)

type SharedActionState string

const (
	SharedActionQueued     SharedActionState = "queued"
	SharedActionDispatched SharedActionState = "dispatched"
	SharedActionSettled    SharedActionState = "settled"
	SharedActionCancelled  SharedActionState = "cancelled"
	SharedActionUncertain  SharedActionState = "uncertain"
)

// SharedAction is one actor's queued or settled shared action. Deduplication
// is scoped to (actor, request ID): the same ID from two actors is two
// requests, and a retried ID from one actor never executes twice.
type SharedAction struct {
	Actor     SharedActor       `json:"actor"`
	RequestID string            `json:"requestId"`
	Kind      string            `json:"kind"`
	Prompt    string            `json:"prompt"`
	Media     []SharedMedia     `json:"media,omitempty"`
	State     SharedActionState `json:"state"`
}

func (c *sharedChatState) findAction(actor SharedActor, requestID string) *SharedAction {
	for _, action := range c.Actions {
		if action.Actor == actor && action.RequestID == requestID {
			return action
		}
	}
	return nil
}

func (s *SharedStore) beginActionLocked(chatID string, actor SharedActor, requestID, kind, prompt string, media []SharedMedia) (SharedAction, bool, error) {
	if actor.quarantined() {
		return SharedAction{}, false, ErrSharedQuarantined
	}
	if requestID == "" {
		return SharedAction{}, false, errors.New("shared: empty request id")
	}
	state := s.chats[chatID]
	if state == nil || state.Controller.Actor.quarantined() || state.Controller.Epoch == 0 {
		return SharedAction{}, false, ErrSharedNoController
	}
	if existing := state.findAction(actor, requestID); existing != nil {
		if existing.Kind != kind || existing.Prompt != prompt || !slices.Equal(existing.Media, media) {
			return SharedAction{}, false, fmt.Errorf("%w: %s", ErrSharedRequestConflict, requestID)
		}
		return cloneSharedAction(*existing), false, nil
	}
	if err := validateSharedMedia(media); err != nil {
		return SharedAction{}, false, err
	}
	size, err := sharedCheckpointSize(chatID, state.Revision+1, []SharedMessage{{
		Actor: actor.ID, Role: "user", Text: prompt, Media: media,
	}})
	if err != nil {
		return SharedAction{}, false, err
	}
	if size > maxSharedCheckpointBytes {
		return SharedAction{}, false, ErrSharedCheckpointTooLarge
	}
	isController := state.Controller.Actor == actor
	actionState := SharedActionQueued
	if isController {
		actionState = SharedActionDispatched
	}
	action := &SharedAction{Actor: actor, RequestID: requestID, Kind: kind, Prompt: prompt, Media: slices.Clone(media), State: actionState}
	previous := state.Actions
	state.Actions = append(previous, action)
	if err := s.persistLocked(); err != nil {
		state.Actions = previous
		return SharedAction{}, false, err
	}
	return cloneSharedAction(*action), true, nil
}

// BeginAction atomically deduplicates an actor's request and reserves direct
// controller execution or foreign queue admission.
func (s *SharedStore) BeginAction(chatID string, actor SharedActor, requestID, kind, prompt string) (SharedAction, bool, error) {
	return s.BeginActionWithMedia(chatID, actor, requestID, kind, prompt, nil)
}

func (s *SharedStore) BeginActionWithMedia(chatID string, actor SharedActor, requestID, kind, prompt string, media []SharedMedia) (SharedAction, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.beginActionLocked(chatID, actor, requestID, kind, prompt, media)
}

// EnqueueAction records one action for later dispatch, including a controller
// follow-up submitted while its current native turn is active.
func (s *SharedStore) EnqueueAction(chatID string, actor SharedActor, requestID, kind, prompt string) (SharedAction, error) {
	return s.EnqueueActionWithMedia(chatID, actor, requestID, kind, prompt, nil)
}

func (s *SharedStore) EnqueueActionWithMedia(chatID string, actor SharedActor, requestID, kind, prompt string, media []SharedMedia) (SharedAction, error) {
	if actor.quarantined() {
		return SharedAction{}, ErrSharedQuarantined
	}
	if requestID == "" {
		return SharedAction{}, errors.New("shared: empty request id")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil || state.Controller.Actor.quarantined() || state.Controller.Epoch == 0 {
		return SharedAction{}, ErrSharedNoController
	}
	if existing := state.findAction(actor, requestID); existing != nil {
		if existing.Kind != kind || existing.Prompt != prompt || !slices.Equal(existing.Media, media) {
			return SharedAction{}, fmt.Errorf("%w: %s", ErrSharedRequestConflict, requestID)
		}
		return cloneSharedAction(*existing), nil
	}
	if err := validateSharedMedia(media); err != nil {
		return SharedAction{}, err
	}
	size, err := sharedCheckpointSize(chatID, state.Revision+1, []SharedMessage{{
		Actor: actor.ID, Role: "user", Text: prompt, Media: media,
	}})
	if err != nil {
		return SharedAction{}, err
	}
	if size > maxSharedCheckpointBytes {
		return SharedAction{}, ErrSharedCheckpointTooLarge
	}
	action := &SharedAction{Actor: actor, RequestID: requestID, Kind: kind, Prompt: prompt, Media: slices.Clone(media), State: SharedActionQueued}
	previous := state.Actions
	state.Actions = append(previous, action)
	if err := s.persistLocked(); err != nil {
		state.Actions = previous
		return SharedAction{}, err
	}
	return cloneSharedAction(*action), nil
}

func cloneSharedAction(action SharedAction) SharedAction {
	action.Media = slices.Clone(action.Media)
	return action
}

// DispatchAction releases a queued action to its actor's engine. The caller
// rechecks project access; this method rechecks the controller identity, the
// epoch and the queued authority, so revocation cannot be outrun by a
// reconnect replaying the same request ID.
func (s *SharedStore) DispatchAction(chatID string, controller SharedController, actor SharedActor, requestID string) (SharedAction, error) {
	if actor.quarantined() {
		return SharedAction{}, ErrSharedQuarantined
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil || state.Controller.Actor.quarantined() {
		return SharedAction{}, ErrSharedNoController
	}
	if state.Controller.Actor != controller.Actor || state.Controller.Epoch != controller.Epoch {
		return SharedAction{}, fmt.Errorf("%w: controller moved since admission", ErrSharedStaleEpoch)
	}
	action := state.findAction(actor, requestID)
	if action == nil {
		return SharedAction{}, fmt.Errorf("shared: request %s is not queued", requestID)
	}
	switch action.State {
	case SharedActionCancelled:
		return SharedAction{}, ErrSharedRevoked
	case SharedActionSettled:
		return cloneSharedAction(*action), nil
	case SharedActionDispatched:
		return SharedAction{}, ErrSharedActionInFlight
	case SharedActionUncertain:
		return SharedAction{}, ErrSharedActionUncertain
	}
	action.State = SharedActionDispatched
	if err := s.persistLocked(); err != nil {
		action.State = SharedActionQueued
		return SharedAction{}, err
	}
	return cloneSharedAction(*action), nil
}

func (s *SharedStore) SettleAction(chatID string, actor SharedActor, requestID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil {
		return ErrSharedNoController
	}
	action := state.findAction(actor, requestID)
	if action == nil {
		return fmt.Errorf("shared: request %s is not queued", requestID)
	}
	if action.State == SharedActionCancelled {
		return ErrSharedRevoked
	}
	if action.State == SharedActionUncertain {
		return ErrSharedActionUncertain
	}
	action.State = SharedActionSettled
	return s.persistLocked()
}

// MarkActionUncertain preserves an attempted action whose engine response was
// lost; callers must not replay it on a successor actor or engine.
func (s *SharedStore) MarkActionUncertain(chatID string, actor SharedActor, requestID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil {
		return ErrSharedNoController
	}
	action := state.findAction(actor, requestID)
	if action == nil {
		return fmt.Errorf("shared: request %s is not recorded", requestID)
	}
	if action.State == SharedActionUncertain {
		return nil
	}
	if action.State != SharedActionDispatched {
		return fmt.Errorf("shared: request %s cannot become uncertain from %s", requestID, action.State)
	}
	action.State = SharedActionUncertain
	return s.persistLocked()
}

// RevokeActor cancels the actor's still-queued authority and reports how many
// actions lost it. Dispatched actions are already on the actor's own engine,
// so they are settled rather than recalled.
func (s *SharedStore) RevokeActor(chatID string, actor SharedActor) (int, error) {
	if actor.quarantined() {
		return 0, ErrSharedQuarantined
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil {
		return 0, nil
	}
	cancelled := 0
	for _, action := range state.Actions {
		if action.Actor != actor || action.State != SharedActionQueued {
			continue
		}
		action.State = SharedActionCancelled
		cancelled++
	}
	if cancelled == 0 {
		return 0, nil
	}
	if err := s.persistLocked(); err != nil {
		return 0, err
	}
	return cancelled, nil
}

// Actions reports the chat's actions in admission order, including cancelled
// and settled ones so a caller can distinguish "not admitted" from "admitted
// then revoked".
func (s *SharedStore) Actions(chatID string) []SharedAction {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil {
		return nil
	}
	out := make([]SharedAction, 0, len(state.Actions))
	for _, action := range state.Actions {
		out = append(out, cloneSharedAction(*action))
	}
	return out
}
