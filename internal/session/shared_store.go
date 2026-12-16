package session

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"slices"
	"sync"

	"github.com/DevNewbie1826/omo-webchat/internal/atomicfile"
)

// SharedStore persists shared execution state (controller, epoch, projection,
// native bindings) durably and serializes every mutation: admission, transfer
// and publication are one serialized stream per store.
type SharedStore struct {
	path string

	mu    sync.Mutex
	chats map[string]*sharedChatState
}

type sharedStoreFile struct {
	Version int                         `json:"version"`
	Chats   map[string]*sharedChatState `json:"chats"`
}

// OpenSharedStore loads the persisted shared execution state, creating it on
// first use. A corrupt file fails closed; it is never reset.
func OpenSharedStore(path string) (*SharedStore, error) {
	store := &SharedStore{path: path, chats: make(map[string]*sharedChatState)}
	raw, err := os.ReadFile(path)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return store, nil
	case err != nil:
		return nil, fmt.Errorf("shared: reading state: %w", err)
	}
	var decoded sharedStoreFile
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return nil, fmt.Errorf("shared: decoding state: %w", err)
	}
	if decoded.Version != 1 {
		return nil, fmt.Errorf("shared: unsupported state version %d", decoded.Version)
	}
	for id, chat := range decoded.Chats {
		if chat != nil {
			store.chats[id] = chat
		}
	}
	return store, nil
}

// persist writes the whole state atomically with owner-only permissions. The
// in-memory swap has already happened; a write failure leaves the next call
// to retry it, and readers never see a partial file.
func (s *SharedStore) persistLocked() error {
	return atomicfile.WriteJSON(s.path, sharedStoreFile{Version: 1, Chats: s.chats}, 0o600)
}

func (s *SharedStore) chatLocked(chatID string) *sharedChatState {
	state := s.chats[chatID]
	if state == nil {
		state = &sharedChatState{}
		s.chats[chatID] = state
	}
	return state
}

// Controller reports the current controller without mutating state.
func (s *SharedStore) Controller(chatID string) (SharedController, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil || state.Controller.Actor.quarantined() || state.Controller.Epoch == 0 {
		return SharedController{}, false
	}
	return state.Controller, true
}

// Projection returns a detached snapshot of published shared history.
func (s *SharedStore) Projection(chatID string) (SharedController, int, []SharedRevision, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil || state.Controller.Actor.quarantined() || state.Controller.Epoch == 0 {
		return SharedController{}, 0, nil, false
	}
	revisions := make([]SharedRevision, len(state.Revisions))
	for i, revision := range state.Revisions {
		revisions[i] = cloneSharedRevision(revision)
	}
	return state.Controller, state.Revision, revisions, true
}

func cloneSharedMessages(messages []SharedMessage) []SharedMessage {
	cloned := slices.Clone(messages)
	for i := range cloned {
		cloned[i].Media = slices.Clone(cloned[i].Media)
	}
	return cloned
}

func cloneSharedRevision(revision SharedRevision) SharedRevision {
	revision.Messages = cloneSharedMessages(revision.Messages)
	return revision
}

// Admit returns the chat's controller. When none is established and establish
// is set, actor becomes the first controller at epoch 1; foreign admissions
// never take over. Identity-less admissions are quarantined, never promoted.
func (s *SharedStore) Admit(chatID string, actor SharedActor, establish bool) (SharedController, error) {
	if actor.quarantined() {
		return SharedController{}, ErrSharedQuarantined
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state != nil && !state.Controller.Actor.quarantined() && state.Controller.Epoch != 0 {
		return state.Controller, nil
	}
	if !establish {
		return SharedController{}, ErrSharedNoController
	}
	state = s.chatLocked(chatID)
	state.Controller = SharedController{Actor: actor, Epoch: 1}
	if err := s.persistLocked(); err != nil {
		delete(s.chats, chatID)
		return SharedController{}, err
	}
	return state.Controller, nil
}

// Transfer moves control to actor after quiesce proves the outgoing route
// settled: no active turn, pending approval, native queue, uncertain
// send/open or unfinished descendant. A quiesce failure changes nothing;
// disconnect, timeout, route close and run.done alone never transfer.
func (s *SharedStore) Transfer(chatID string, actor SharedActor, quiesce func() error) (SharedController, error) {
	if actor.quarantined() {
		return SharedController{}, ErrSharedQuarantined
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil || state.Controller.Actor.quarantined() {
		return SharedController{}, ErrSharedNoController
	}
	if state.Controller.Actor == actor {
		return state.Controller, nil
	}
	for _, action := range state.Actions {
		switch action.State {
		case SharedActionDispatched:
			return SharedController{}, fmt.Errorf("%w: %w", ErrSharedNotQuiescent, ErrSharedActionInFlight)
		case SharedActionUncertain:
			return SharedController{}, fmt.Errorf("%w: %w", ErrSharedNotQuiescent, ErrSharedActionUncertain)
		}
	}
	if err := quiesce(); err != nil {
		return SharedController{}, fmt.Errorf("%w: %w", ErrSharedNotQuiescent, err)
	}
	previous := state.Controller
	state.Controller = SharedController{Actor: actor, Epoch: previous.Epoch + 1}
	if err := s.persistLocked(); err != nil {
		state.Controller = previous
		return SharedController{}, err
	}
	return state.Controller, nil
}

// Publish appends one revision to the server-owned projection. Only the
// controller at the current epoch may publish; authorization is rechecked by
// the caller before this serialized publication point.
func (s *SharedStore) Publish(chatID string, actor SharedActor, epoch uint64, messages []SharedMessage) (SharedRevision, error) {
	if len(messages) == 0 {
		return SharedRevision{}, errors.New("shared: empty publication")
	}
	if len(messages) > maxSharedCheckpointMessages {
		return SharedRevision{}, ErrSharedCheckpointTooLarge
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil {
		return SharedRevision{}, ErrSharedNoController
	}
	if err := state.requireController(actor, epoch); err != nil {
		return SharedRevision{}, err
	}
	for _, message := range messages {
		if message.Actor != actor.ID {
			return SharedRevision{}, ErrSharedQuarantined
		}
		if err := validateSharedMedia(message.Media); err != nil {
			return SharedRevision{}, err
		}
		switch message.Role {
		case "user", "assistant", "tool":
		default:
			return SharedRevision{}, fmt.Errorf("shared: unsupported message role %q", message.Role)
		}
	}
	revision := SharedRevision{Revision: state.Revision + 1, Actor: actor.ID, Messages: cloneSharedMessages(messages)}
	checkpointSize, err := sharedCheckpointSize(chatID, revision.Revision, revision.Messages)
	if err != nil {
		return SharedRevision{}, err
	}
	if checkpointSize > maxSharedCheckpointBytes {
		return SharedRevision{}, ErrSharedCheckpointTooLarge
	}
	revision.Hash = revision.hash()
	binding := state.Bindings[actor.ID]
	if binding != nil && binding.Generation == actor.Generation {
		binding.AppliedRevision = revision.Revision
	}
	state.Revisions = append(state.Revisions, revision)
	state.Revision = revision.Revision
	if err := s.persistLocked(); err != nil {
		state.Revisions = state.Revisions[:len(state.Revisions)-1]
		state.Revision = revision.Revision - 1
		if binding != nil && binding.Generation == actor.Generation {
			binding.AppliedRevision = revision.Revision - 1
		}
		return SharedRevision{}, err
	}
	return revision, nil
}

// Due returns the published revisions a binding has not imported yet, in
// order. A returning actor only ever receives the missing tail.
func (s *SharedStore) Due(chatID string, actor SharedActor) ([]SharedRevision, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil {
		return nil, nil
	}
	binding, err := state.binding(actor)
	if err != nil {
		return nil, err
	}
	if binding.AppliedRevision >= state.Revision {
		return nil, nil
	}
	due := make([]SharedRevision, 0, state.Revision-binding.AppliedRevision)
	for _, revision := range state.Revisions {
		if revision.Revision > binding.AppliedRevision {
			due = append(due, cloneSharedRevision(revision))
		}
	}
	return due, nil
}

// MarkApplied records one imported revision against its actor's binding. A
// replay after acknowledgment loss converges on the recorded mapping; a
// conflicting mapping for the same revision fails closed.
func (s *SharedStore) MarkApplied(chatID string, actor SharedActor, revision SharedRevision) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil {
		return ErrSharedNoController
	}
	binding, err := state.binding(actor)
	if err != nil {
		return err
	}
	if revision.Revision <= binding.AppliedRevision {
		for _, published := range state.Revisions {
			if published.Revision == revision.Revision && published.Hash != revision.Hash {
				return fmt.Errorf("%w: revision %d", ErrSharedCheckpointConflict, revision.Revision)
			}
		}
		return nil
	}
	if revision.Revision > state.Revision {
		return fmt.Errorf("shared: revision %d is not published", revision.Revision)
	}
	published := state.Revisions[revision.Revision-1]
	if published.Hash != revision.Hash {
		return fmt.Errorf("%w: revision %d", ErrSharedCheckpointConflict, revision.Revision)
	}
	binding.AppliedRevision = revision.Revision
	return s.persistLocked()
}

// BindingFor reports the actor's native binding. A missing binding is not an
// error: the caller creates the actor's native identity on first route open.
func (s *SharedStore) BindingFor(chatID string, actor SharedActor) (SharedBinding, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil {
		return SharedBinding{}, nil
	}
	binding := state.Bindings[actor.ID]
	if binding == nil {
		return SharedBinding{}, nil
	}
	if actor.Generation != "" && binding.Generation != "" && binding.Generation != actor.Generation {
		return SharedBinding{}, nil
	}
	return *binding, nil
}

// BindNative records the actor's own native identity. An existing different
// identity is never rewritten: the original UUID/path wins, so a returning
// actor always resumes their original native session.
func (s *SharedStore) BindNative(chatID string, actor SharedActor, sessionID, sessionFile string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chatLocked(chatID)
	binding, err := state.binding(actor)
	if err != nil {
		return err
	}
	if binding.SessionID != "" && (binding.SessionID != sessionID || binding.SessionFile != sessionFile) {
		return fmt.Errorf("shared: native identity rewrite refused for %s", actor.ID)
	}
	binding.SessionID = sessionID
	binding.SessionFile = sessionFile
	return s.persistLocked()
}

// PublishedMessages reads and re-baselines how much of the actor's native
// tail entered the projection (compaction rewinds the native message count).
func (s *SharedStore) PublishedMessages(chatID string, actor SharedActor) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil || state.Bindings[actor.ID] == nil {
		return 0
	}
	return state.Bindings[actor.ID].PublishedMessages
}

// SetPublishedMessages records the native-tail publication cursor.
func (s *SharedStore) SetPublishedMessages(chatID string, actor SharedActor, count int) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.chats[chatID]
	if state == nil {
		return ErrSharedNoController
	}
	binding, err := state.binding(actor)
	if err != nil {
		return err
	}
	binding.PublishedMessages = count
	return s.persistLocked()
}
