package session

import (
	"errors"
	"testing"
)

func TestSharedCheckpoint(t *testing.T) {
	alice := SharedActor{ID: "alice", Generation: "gen-a"}
	bob := SharedActor{ID: "bob", Generation: "gen-b"}
	turn := []SharedMessage{
		{Actor: "alice", Role: "user", Text: "question"},
		{Actor: "alice", Role: "assistant", Text: "answer"},
	}

	t.Run("publication is serialized attributed and durable", func(t *testing.T) {
		store, path := openSharedStore(t)
		controller, err := store.Admit("chat", alice, true)
		if err != nil {
			t.Fatal(err)
		}
		revision, err := store.Publish("chat", alice, controller.Epoch, turn)
		if err != nil {
			t.Fatal(err)
		}
		if revision.Revision != 1 || revision.Actor != "alice" || revision.Hash == "" {
			t.Fatalf("revision = %+v", revision)
		}
		reloaded, err := OpenSharedStore(path)
		if err != nil {
			t.Fatal(err)
		}
		again, err := reloaded.Publish("chat", alice, controller.Epoch, turn)
		if err != nil {
			t.Fatal(err)
		}
		if again.Revision != 2 || again.Hash == revision.Hash {
			t.Fatalf("second publication = %+v, want revision 2 with revision-chained hash", again)
		}
	})

	t.Run("foreign or stale publication is refused", func(t *testing.T) {
		store, _ := openSharedStore(t)
		controller, err := store.Admit("chat", alice, true)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.Publish("chat", bob, controller.Epoch, turn); !errors.Is(err, ErrSharedNotController) {
			t.Fatalf("foreign publish = %v", err)
		}
		if _, err := store.Publish("chat", alice, controller.Epoch+1, turn); !errors.Is(err, ErrSharedStaleEpoch) {
			t.Fatalf("stale publish = %v", err)
		}
	})

	t.Run("returning actor imports only the missing tail", func(t *testing.T) {
		store, _ := openSharedStore(t)
		controller, err := store.Admit("chat", alice, true)
		if err != nil {
			t.Fatal(err)
		}
		first, err := store.Publish("chat", alice, controller.Epoch, turn)
		if err != nil {
			t.Fatal(err)
		}
		second, err := store.Publish("chat", alice, controller.Epoch, []SharedMessage{{Actor: "alice", Role: "user", Text: "again"}})
		if err != nil {
			t.Fatal(err)
		}
		due, err := store.Due("chat", bob)
		if err != nil {
			t.Fatal(err)
		}
		if len(due) != 2 || due[0].Revision != 1 || due[1].Revision != 2 {
			t.Fatalf("due = %+v", due)
		}
		if err := store.MarkApplied("chat", bob, first); err != nil {
			t.Fatal(err)
		}
		due, err = store.Due("chat", bob)
		if err != nil {
			t.Fatal(err)
		}
		if len(due) != 1 || due[0].Revision != 2 {
			t.Fatalf("due after import = %+v", due)
		}
		// Acknowledgment loss replays the recorded mapping and converges.
		if err := store.MarkApplied("chat", bob, second); err != nil {
			t.Fatal(err)
		}
		if err := store.MarkApplied("chat", bob, second); err != nil {
			t.Fatalf("replay after ack loss = %v", err)
		}
		if due, err = store.Due("chat", bob); err != nil || len(due) != 0 {
			t.Fatalf("due after replay = %+v %v", due, err)
		}
	})

	t.Run("publishing actor already has the new revision", func(t *testing.T) {
		store, _ := openSharedStore(t)
		if _, err := store.Admit("chat", alice, true); err != nil {
			t.Fatal(err)
		}
		if err := store.BindNative("chat", alice, "native-a", "/sessions/alice.jsonl"); err != nil {
			t.Fatal(err)
		}
		revision, err := store.Publish("chat", alice, 1, turn)
		if err != nil {
			t.Fatal(err)
		}
		due, err := store.Due("chat", alice)
		if err != nil || len(due) != 0 {
			t.Fatalf("publisher's unapplied revisions = %+v (%v), want none after revision %d", due, err, revision.Revision)
		}
	})

	t.Run("conflicting replay mapping fails closed", func(t *testing.T) {
		store, _ := openSharedStore(t)
		controller, err := store.Admit("chat", alice, true)
		if err != nil {
			t.Fatal(err)
		}
		revision, err := store.Publish("chat", alice, controller.Epoch, turn)
		if err != nil {
			t.Fatal(err)
		}
		if err := store.MarkApplied("chat", bob, revision); err != nil {
			t.Fatal(err)
		}
		forged := revision
		forged.Hash = "00" + forged.Hash[2:]
		if err := store.MarkApplied("chat", bob, forged); !errors.Is(err, ErrSharedCheckpointConflict) {
			t.Fatalf("forged replay = %v, want ErrSharedCheckpointConflict", err)
		}
	})

	t.Run("native identity never rewrites a returning actor", func(t *testing.T) {
		store, _ := openSharedStore(t)
		if _, err := store.Admit("chat", alice, true); err != nil {
			t.Fatal(err)
		}
		if err := store.BindNative("chat", alice, "uuid-a", "/home/a/session.jsonl"); err != nil {
			t.Fatal(err)
		}
		if err := store.BindNative("chat", alice, "uuid-b", "/home/b/session.jsonl"); err == nil {
			t.Fatal("identity rewrite accepted")
		}
		binding, err := store.BindingFor("chat", alice)
		if err != nil {
			t.Fatal(err)
		}
		if binding.SessionID != "uuid-a" || binding.SessionFile != "/home/a/session.jsonl" {
			t.Fatalf("binding rewritten: %+v", binding)
		}
		// Account-generation replacement reports no binding: the dead
		// generation's native identity is never resumed.
		replacement := SharedActor{ID: "alice", Generation: "gen-a2"}
		binding, err = store.BindingFor("chat", replacement)
		if err != nil {
			t.Fatal(err)
		}
		if binding.SessionID != "" {
			t.Fatalf("dead generation binding resumed: %+v", binding)
		}
	})
}

func TestSharedProjectionReturnsDetachedSnapshot(t *testing.T) {
	// Given
	store, _ := openSharedStore(t)
	alice := SharedActor{ID: "alice", Generation: "gen-a"}
	controller, err := store.Admit("chat", alice, true)
	if err != nil {
		t.Fatal(err)
	}
	published, err := store.Publish("chat", alice, controller.Epoch, []SharedMessage{
		{Actor: "alice", Role: "user", Text: "shared question", Media: []SharedMedia{{Data: "aW1hZ2U=", MimeType: "image/png"}}},
		{Actor: "alice", Role: "assistant", Text: "shared answer"},
	})
	if err != nil {
		t.Fatal(err)
	}
	// When
	gotController, revision, projection, ok := store.Projection("chat")
	if !ok {
		t.Fatal("projection missing after publish")
	}
	projection[0].Messages[0].Text = "caller mutation"
	projection[0].Messages[0].Media[0].Data = "caller mutation"
	_, _, again, ok := store.Projection("chat")
	// Then
	if !ok || gotController != controller || revision != published.Revision ||
		again[0].Messages[0].Text != "shared question" || again[0].Messages[0].Media[0].Data != "aW1hZ2U=" {
		t.Fatalf("projection = %+v, controller=%+v revision=%d ok=%v", again, gotController, revision, ok)
	}
}
