package session

import (
	"errors"
	"path/filepath"
	"reflect"
	"testing"
)

func newSharedStore(t *testing.T) *SharedStore {
	t.Helper()
	store, err := OpenSharedStore(filepath.Join(t.TempDir(), "shared.json"))
	if err != nil {
		t.Fatal(err)
	}
	return store
}

func sharedTestActor(id, generation string) SharedActor {
	return SharedActor{ID: id, Generation: generation}
}

func sharedTestRevision(t *testing.T, text string) SharedRevision {
	t.Helper()
	revision := SharedRevision{Revision: 1, Actor: "alice", Messages: []SharedMessage{{Actor: "alice", Role: "assistant", Text: text}}}
	revision.Hash = revision.hash()
	return revision
}

func TestSharedDedup(t *testing.T) {
	store := newSharedStore(t)
	alice, bob := sharedTestActor("alice", "g1"), sharedTestActor("bob", "g1")
	if _, err := store.Admit("chat", alice, true); err != nil {
		t.Fatal(err)
	}

	t.Run("a retried request id queues once", func(t *testing.T) {
		first, err := store.EnqueueAction("chat", bob, "req-1", "prompt", "ship it")
		if err != nil {
			t.Fatal(err)
		}
		replay, err := store.EnqueueAction("chat", bob, "req-1", "prompt", "ship it")
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(replay, first) {
			t.Fatalf("replay = %+v, want the recorded action %+v", replay, first)
		}
		if queued := store.Actions("chat"); len(queued) != 1 {
			t.Fatalf("queued actions = %d, want 1", len(queued))
		}
	})

	t.Run("the same request id from another actor is a distinct request", func(t *testing.T) {
		carol := sharedTestActor("carol", "g1")
		if _, err := store.EnqueueAction("chat", carol, "req-1", "prompt", "ship it"); err != nil {
			t.Fatal(err)
		}
		if queued := store.Actions("chat"); len(queued) != 2 {
			t.Fatalf("queued actions = %d, want bob's and carol's", len(queued))
		}
	})

	t.Run("one actor reusing an id for a different prompt is refused", func(t *testing.T) {
		if _, err := store.EnqueueAction("chat", bob, "req-1", "prompt", "something else"); !errors.Is(err, ErrSharedRequestConflict) {
			t.Fatalf("conflicting reuse = %v, want ErrSharedRequestConflict", err)
		}
	})
	t.Run("one actor reusing an id for different media is refused", func(t *testing.T) {
		media := []SharedMedia{{Data: "aW1hZ2U=", MimeType: "image/png"}}
		if _, err := store.EnqueueActionWithMedia("chat", bob, "req-1", "prompt", "ship it", media); !errors.Is(err, ErrSharedRequestConflict) {
			t.Fatalf("media reuse conflict = %v, want ErrSharedRequestConflict", err)
		}
	})
}

func TestSharedActionLedgerPersistsActorScopedDeduplication(t *testing.T) {
	path := filepath.Join(t.TempDir(), "shared.json")
	store, err := OpenSharedStore(path)
	if err != nil {
		t.Fatal(err)
	}
	alice, bob := sharedTestActor("alice", "g1"), sharedTestActor("bob", "g1")
	if _, err := store.Admit("chat", alice, true); err != nil {
		t.Fatal(err)
	}

	first, created, err := store.BeginAction("chat", alice, "same-id", "prompt", "owned turn")
	if err != nil || !created || first.State != SharedActionDispatched {
		t.Fatalf("first controller action = %+v, created=%v, err=%v", first, created, err)
	}
	replay, created, err := store.BeginAction("chat", alice, "same-id", "prompt", "owned turn")
	if err != nil || created || !reflect.DeepEqual(replay, first) {
		t.Fatalf("controller replay = %+v, created=%v, err=%v", replay, created, err)
	}

	foreign, created, err := store.BeginAction("chat", bob, "same-id", "prompt", "foreign turn")
	if err != nil || !created || foreign.State != SharedActionQueued {
		t.Fatalf("foreign action = %+v, created=%v, err=%v", foreign, created, err)
	}

	reloaded, err := OpenSharedStore(path)
	if err != nil {
		t.Fatal(err)
	}
	replay, created, err = reloaded.BeginAction("chat", bob, "same-id", "prompt", "foreign turn")
	if err != nil || created || !reflect.DeepEqual(replay, foreign) {
		t.Fatalf("reloaded replay = %+v, created=%v, err=%v", replay, created, err)
	}
	if actions := reloaded.Actions("chat"); len(actions) != 2 {
		t.Fatalf("persisted actor-scoped actions = %d, want 2", len(actions))
	}
}

func TestSharedQueueRequiresController(t *testing.T) {
	store := newSharedStore(t)
	bob := sharedTestActor("bob", "g1")
	if _, err := store.EnqueueAction("chat", bob, "req-1", "prompt", "run tests"); !errors.Is(err, ErrSharedNoController) {
		t.Fatalf("enqueue before controller admission = %v, want ErrSharedNoController", err)
	}
	if queued := store.Actions("chat"); len(queued) != 0 {
		t.Fatalf("actions without controller = %d, want 0", len(queued))
	}
}

func TestSharedControllerCanQueueFollowUpWhileItsTurnIsActive(t *testing.T) {
	store := newSharedStore(t)
	alice := sharedTestActor("alice", "g1")
	controller, err := store.Admit("chat", alice, true)
	if err != nil {
		t.Fatal(err)
	}
	action, err := store.EnqueueAction("chat", alice, "follow-up", "follow_up", "continue after the current turn")
	if err != nil {
		t.Fatal(err)
	}
	if action.State != SharedActionQueued {
		t.Fatalf("controller follow-up state = %q, want queued", action.State)
	}
	dispatched, err := store.DispatchAction("chat", controller, alice, "follow-up")
	if err != nil || dispatched.State != SharedActionDispatched {
		t.Fatalf("follow-up dispatch = %+v (%v)", dispatched, err)
	}
}

func TestSharedDispatchIsSingleUse(t *testing.T) {
	store := newSharedStore(t)
	alice, bob := sharedTestActor("alice", "g1"), sharedTestActor("bob", "g1")
	controller, err := store.Admit("chat", alice, true)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.EnqueueAction("chat", bob, "req-1", "prompt", "run once"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.DispatchAction("chat", controller, bob, "req-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := store.DispatchAction("chat", controller, bob, "req-1"); !errors.Is(err, ErrSharedActionInFlight) {
		t.Fatalf("duplicate dispatch = %v, want ErrSharedActionInFlight", err)
	}
}

func TestSharedUncertainActionNeverReplays(t *testing.T) {
	store, path := openSharedStore(t)
	alice := sharedTestActor("alice", "g1")
	if _, err := store.Admit("chat", alice, true); err != nil {
		t.Fatal(err)
	}
	first, created, err := store.BeginAction("chat", alice, "uncertain", "prompt", "may have been delivered")
	if err != nil || !created || first.State != SharedActionDispatched {
		t.Fatalf("initial action = %+v, created=%v, err=%v", first, created, err)
	}
	if err := store.MarkActionUncertain("chat", alice, "uncertain"); err != nil {
		t.Fatal(err)
	}
	bob := sharedTestActor("bob", "g1")
	restarted, err := OpenSharedStore(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := restarted.Transfer("chat", bob, func() error { return nil }); !errors.Is(err, ErrSharedNotQuiescent) ||
		!errors.Is(err, ErrSharedActionUncertain) {
		t.Fatalf("uncertain action handoff = %v, want ErrSharedNotQuiescent wrapping ErrSharedActionUncertain", err)
	}
	replay, created, err := restarted.BeginAction("chat", alice, "uncertain", "prompt", "may have been delivered")
	if err != nil || created || replay.State != SharedActionUncertain {
		t.Fatalf("uncertain replay = %+v, created=%v, err=%v", replay, created, err)
	}
}

func TestSharedRevocation(t *testing.T) {
	store := newSharedStore(t)
	alice, bob := sharedTestActor("alice", "g1"), sharedTestActor("bob", "g1")
	controller, err := store.Admit("chat", alice, true)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.EnqueueAction("chat", bob, "req-1", "prompt", "run tests"); err != nil {
		t.Fatal(err)
	}

	cancelled, err := store.RevokeActor("chat", bob)
	if err != nil {
		t.Fatal(err)
	}
	if cancelled != 1 {
		t.Fatalf("cancelled = %d, want 1", cancelled)
	}

	t.Run("revoked authority never dispatches", func(t *testing.T) {
		if _, err := store.DispatchAction("chat", controller, bob, "req-1"); !errors.Is(err, ErrSharedRevoked) {
			t.Fatalf("dispatch after revocation = %v, want ErrSharedRevoked", err)
		}
	})

	t.Run("a reconnect replaying the id still cannot dispatch", func(t *testing.T) {
		if _, err := store.EnqueueAction("chat", bob, "req-1", "prompt", "run tests"); err != nil {
			t.Fatalf("replay after revocation = %v, want the recorded cancelled action", err)
		}
		if _, err := store.DispatchAction("chat", controller, bob, "req-1"); !errors.Is(err, ErrSharedRevoked) {
			t.Fatalf("replayed dispatch = %v, want ErrSharedRevoked", err)
		}
	})

	t.Run("account generation revocation does not cancel its replacement", func(t *testing.T) {
		replacement := sharedTestActor("bob", "g2")
		if _, err := store.EnqueueAction("chat", replacement, "req-2", "prompt", "new account work"); err != nil {
			t.Fatal(err)
		}
		cancelled, err := store.RevokeActor("chat", bob)
		if err != nil || cancelled != 0 {
			t.Fatalf("old-generation revoke = %d (%v), want no g2 cancellations", cancelled, err)
		}
		actions := store.Actions("chat")
		if len(actions) != 2 || actions[1].State != SharedActionQueued {
			t.Fatalf("replacement actions = %+v, want g2 action still queued", actions)
		}
	})
}

func TestSharedQuarantine(t *testing.T) {
	store := newSharedStore(t)
	if _, err := store.Admit("chat", sharedTestActor("alice", "g1"), true); err != nil {
		t.Fatal(err)
	}

	t.Run("identity-less admissions never become controller", func(t *testing.T) {
		if _, err := store.Admit("other", SharedActor{}, true); !errors.Is(err, ErrSharedQuarantined) {
			t.Fatalf("identity-less admit = %v, want ErrSharedQuarantined", err)
		}
		if _, ok := store.Controller("other"); ok {
			t.Fatal("identity-less admission established a controller")
		}
	})

	t.Run("a legacy record without a generation stays quarantined", func(t *testing.T) {
		if _, err := store.Admit("chat", SharedActor{ID: "bob"}, false); !errors.Is(err, ErrSharedQuarantined) {
			t.Fatalf("generation-less admit = %v, want ErrSharedQuarantined", err)
		}
		if _, err := store.EnqueueAction("chat", SharedActor{ID: "bob"}, "req-1", "prompt", "hello"); !errors.Is(err, ErrSharedQuarantined) {
			t.Fatalf("generation-less enqueue = %v, want ErrSharedQuarantined", err)
		}
		if queued := store.Actions("chat"); len(queued) != 0 {
			t.Fatalf("quarantined actor queued %d actions, want 0", len(queued))
		}
	})

	t.Run("a replaced account generation never reuses the old binding", func(t *testing.T) {
		bob := sharedTestActor("bob", "g1")
		if err := store.BindNative("chat", bob, "native-1", "/sessions/bob-1.jsonl"); err != nil {
			t.Fatal(err)
		}
		replaced := sharedTestActor("bob", "g2")
		if binding, err := store.BindingFor("chat", replaced); err != nil || binding.SessionID != "" {
			t.Fatalf("binding after generation replacement = %+v (%v), want empty", binding, err)
		}
		if err := store.BindNative("chat", replaced, "native-2", "/sessions/bob-2.jsonl"); err != nil {
			t.Fatal(err)
		}
		binding, err := store.BindingFor("chat", replaced)
		if err != nil || binding.SessionID != "native-2" {
			t.Fatalf("replacement binding = %+v (%v), want native-2", binding, err)
		}
	})
}

func TestSharedHandoff(t *testing.T) {
	store := newSharedStore(t)
	alice, bob := sharedTestActor("alice", "g1"), sharedTestActor("bob", "g1")
	first, err := store.Admit("chat", alice, true)
	if err != nil {
		t.Fatal(err)
	}

	t.Run("a busy route never transfers control", func(t *testing.T) {
		busy := errors.New("turn in flight")
		_, err := store.Transfer("chat", bob, func() error { return busy })
		if !errors.Is(err, ErrSharedNotQuiescent) || !errors.Is(err, busy) {
			t.Fatalf("busy transfer = %v, want ErrSharedNotQuiescent wrapping the cause", err)
		}
		if controller, ok := store.Controller("chat"); !ok || controller != first {
			t.Fatalf("controller after refused transfer = %+v, want unchanged %+v", controller, first)
		}
	})

	second, err := store.Transfer("chat", bob, func() error { return nil })
	if err != nil {
		t.Fatal(err)
	}
	if second.Epoch != first.Epoch+1 || second.Actor != bob {
		t.Fatalf("transfer = %+v, want bob at epoch %d", second, first.Epoch+1)
	}

	t.Run("a completed transfer fences the previous controller", func(t *testing.T) {
		if _, err := store.Publish("chat", alice, first.Epoch, []SharedMessage{{Actor: "alice", Role: "user", Text: "late"}}); !errors.Is(err, ErrSharedNotController) {
			t.Fatalf("publish by previous controller = %v, want ErrSharedNotController", err)
		}
		if _, err := store.Publish("chat", bob, first.Epoch, []SharedMessage{{Actor: "bob", Role: "user", Text: "stale epoch"}}); !errors.Is(err, ErrSharedStaleEpoch) {
			t.Fatalf("publish at old epoch = %v, want ErrSharedStaleEpoch", err)
		}
	})
}

func TestSharedCompactionReplay(t *testing.T) {
	store := newSharedStore(t)
	alice := sharedTestActor("alice", "g1")
	bob := sharedTestActor("bob", "g1")
	controller, err := store.Admit("chat", alice, true)
	if err != nil {
		t.Fatal(err)
	}
	first, err := store.Publish("chat", alice, controller.Epoch, []SharedMessage{{Actor: "alice", Role: "assistant", Text: "first result"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := store.MarkApplied("chat", bob, first); err != nil {
		t.Fatal(err)
	}
	second, err := store.Publish("chat", alice, controller.Epoch, []SharedMessage{{Actor: "alice", Role: "assistant", Text: "second result"}})
	if err != nil {
		t.Fatal(err)
	}

	t.Run("only the missing revision is due", func(t *testing.T) {
		due, err := store.Due("chat", bob)
		if err != nil {
			t.Fatal(err)
		}
		if len(due) != 1 || due[0].Hash != second.Hash {
			t.Fatalf("due = %+v, want only revision 2", due)
		}
	})

	t.Run("compaction rewinds the publication cursor without losing revision identity", func(t *testing.T) {
		if err := store.SetPublishedMessages("chat", alice, 4); err != nil {
			t.Fatal(err)
		}
		if err := store.SetPublishedMessages("chat", alice, 1); err != nil {
			t.Fatal(err)
		}
		if got := store.PublishedMessages("chat", alice); got != 1 {
			t.Fatalf("publication cursor = %d, want 1", got)
		}
	})

	t.Run("replaying an imported revision converges on the recorded mapping", func(t *testing.T) {
		if err := store.MarkApplied("chat", bob, second); err != nil {
			t.Fatal(err)
		}
		if err := store.MarkApplied("chat", bob, second); err != nil {
			t.Fatalf("replayed import = %v, want convergence", err)
		}
		if err := store.MarkApplied("chat", bob, first); err != nil {
			t.Fatalf("out-of-order replay = %v, want idempotent", err)
		}
	})

	t.Run("a conflicting mapping for an applied revision fails closed", func(t *testing.T) {
		forged := second
		forged.Hash = "deadbeef"
		if err := store.MarkApplied("chat", bob, forged); !errors.Is(err, ErrSharedCheckpointConflict) {
			t.Fatalf("conflicting replay = %v, want ErrSharedCheckpointConflict", err)
		}
	})
}
