package session

import (
	"context"
	"path/filepath"
	"testing"
)

type sharedCursorStoreFixture struct {
	cursor Cursor
}

func (f *sharedCursorStoreFixture) CursorForOpen(context.Context, string) (Cursor, error) {
	return f.cursor, nil
}

func (f *sharedCursorStoreFixture) CursorFor(context.Context, string) (Cursor, error) {
	return f.cursor, nil
}

func (f *sharedCursorStoreFixture) SaveCursor(_ context.Context, _ string, cursor Cursor) error {
	f.cursor = cursor
	return nil
}

func (f *sharedCursorStoreFixture) UpdateIdentity(_ context.Context, _ string, sessionFile, durableID string) error {
	f.cursor.SessionFile = sessionFile
	f.cursor.DurableSessionID = durableID
	return nil
}

func (f *sharedCursorStoreFixture) UpdateName(_ context.Context, _ string, name, source string) error {
	f.cursor.Name = name
	f.cursor.NameSource = source
	return nil
}

func TestSharedCursorStoreSeparatesNativeHistoryByActor(t *testing.T) {
	shared, err := OpenSharedStore(filepath.Join(t.TempDir(), "shared.json"))
	if err != nil {
		t.Fatal(err)
	}
	alice := sharedTestActor("alice", "g1")
	bob := sharedTestActor("bob", "g1")
	if _, err := shared.Admit("chat", alice, true); err != nil {
		t.Fatal(err)
	}
	if err := shared.BindNative("chat", alice, "alice-session", "/private/alice.jsonl"); err != nil {
		t.Fatal(err)
	}

	base := &sharedCursorStoreFixture{cursor: Cursor{
		SessionFile: "/project-visible/creator.jsonl", DurableSessionID: "creator-session",
	}}
	store := NewSharedCursorStore(base, shared)

	bobContext := WithSharedActorContext(context.Background(), bob)
	bobCursor, err := store.CursorForOpen(bobContext, "chat")
	if err != nil {
		t.Fatal(err)
	}
	if bobCursor.SessionFile != "" || bobCursor.DurableSessionID != "" {
		t.Fatalf("bob inherited the creator cursor: %+v", bobCursor)
	}
	if err := store.UpdateIdentity(bobContext, "chat", "/private/bob.jsonl", "bob-session"); err != nil {
		t.Fatal(err)
	}

	aliceContext := WithSharedActorContext(context.Background(), alice)
	aliceCursor, err := store.CursorForOpen(aliceContext, "chat")
	if err != nil {
		t.Fatal(err)
	}
	bobCursor, err = store.CursorForOpen(bobContext, "chat")
	if err != nil {
		t.Fatal(err)
	}
	if aliceCursor.SessionFile != "/private/alice.jsonl" || aliceCursor.DurableSessionID != "alice-session" {
		t.Fatalf("alice cursor = %+v", aliceCursor)
	}
	if bobCursor.SessionFile != "/private/bob.jsonl" || bobCursor.DurableSessionID != "bob-session" {
		t.Fatalf("bob cursor = %+v", bobCursor)
	}
	if base.cursor.SessionFile != "/project-visible/creator.jsonl" || base.cursor.DurableSessionID != "creator-session" {
		t.Fatalf("shared chat rewrote project-visible cursor: %+v", base.cursor)
	}
}
