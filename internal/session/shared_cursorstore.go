package session

import "context"

type sharedActorContextKey struct{}

// SharedActorContextFrom returns the actor pinned to a shared chat acquisition.
func SharedActorContextFrom(ctx context.Context) (SharedActor, bool) {
	actor, ok := ctx.Value(sharedActorContextKey{}).(SharedActor)
	return actor, ok
}

// WithSharedActorContext binds authenticated actor authority to one manager operation.
func WithSharedActorContext(ctx context.Context, actor SharedActor) context.Context {
	return context.WithValue(ctx, sharedActorContextKey{}, actor)
}

// SharedChatActorRef adds actor authority to a manager ChatRef without changing
// the logical chat identifier exposed to persistence and client-facing frames.
type SharedChatActorRef interface {
	SharedActor() SharedActor
}

type SharedChatControllerRef interface {
	SharedChatActorRef
	SharedControllerEpoch() uint64
}

// SharedCheckpointCursorStore exposes the durable shared projection ledger to
// Manager before the actor's native session is opened.
type SharedCheckpointCursorStore interface {
	PendingSharedCheckpoints(string, SharedActor) ([]SharedRevision, error)
	MarkSharedCheckpointApplied(string, SharedActor, SharedRevision) error
}

// SharedCursorStore keeps each actor's native history in SharedStore while
// retaining the base cursor store only for shared chat metadata such as title.
type SharedCursorStore struct {
	base   CursorStore
	shared *SharedStore
}

func NewSharedCursorStore(base CursorStore, shared *SharedStore) *SharedCursorStore {
	return &SharedCursorStore{base: base, shared: shared}
}

func (s *SharedCursorStore) cursor(ctx context.Context, chatID string) (Cursor, error) {
	actor, shared := SharedActorContextFrom(ctx)
	if !shared {
		return s.base.CursorFor(ctx, chatID)
	}
	metadata, err := s.base.CursorFor(ctx, chatID)
	if err != nil {
		return Cursor{}, err
	}
	binding, err := s.shared.BindingFor(chatID, actor)
	if err != nil {
		return Cursor{}, err
	}
	metadata.SessionFile = binding.SessionFile
	metadata.DurableSessionID = binding.SessionID
	metadata.InPlace = false
	metadata.AutoEnrolled = false
	metadata.WritePrepared = false
	return metadata, nil
}

func (s *SharedCursorStore) CursorForOpen(ctx context.Context, chatID string) (Cursor, error) {
	if _, shared := SharedActorContextFrom(ctx); !shared {
		return s.base.CursorForOpen(ctx, chatID)
	}
	return s.cursor(ctx, chatID)
}

func (s *SharedCursorStore) CursorFor(ctx context.Context, chatID string) (Cursor, error) {
	return s.cursor(ctx, chatID)
}

func (s *SharedCursorStore) SaveCursor(ctx context.Context, chatID string, cursor Cursor) error {
	actor, shared := SharedActorContextFrom(ctx)
	if !shared {
		return s.base.SaveCursor(ctx, chatID, cursor)
	}
	return s.bindActor(chatID, actor, cursor.SessionFile, cursor.DurableSessionID)
}

func (s *SharedCursorStore) UpdateIdentity(ctx context.Context, chatID, sessionFile, durableID string) error {
	actor, shared := SharedActorContextFrom(ctx)
	if !shared {
		return s.base.UpdateIdentity(ctx, chatID, sessionFile, durableID)
	}
	return s.bindActor(chatID, actor, sessionFile, durableID)
}

func (s *SharedCursorStore) UpdateName(ctx context.Context, chatID, name, source string) error {
	return s.base.UpdateName(ctx, chatID, name, source)
}

func (s *SharedCursorStore) bindActor(chatID string, actor SharedActor, sessionFile, durableID string) error {
	if sessionFile == "" || durableID == "" {
		return nil
	}
	return s.shared.BindNative(chatID, actor, durableID, sessionFile)
}

func (s *SharedCursorStore) PendingSharedCheckpoints(chatID string, actor SharedActor) ([]SharedRevision, error) {
	return s.shared.Due(chatID, actor)
}

func (s *SharedCursorStore) MarkSharedCheckpointApplied(chatID string, actor SharedActor, revision SharedRevision) error {
	return s.shared.MarkApplied(chatID, actor, revision)
}
