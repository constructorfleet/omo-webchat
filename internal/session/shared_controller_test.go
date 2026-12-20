package session

import (
	"errors"
	"strings"
	"testing"
)

func openSharedStore(t *testing.T) (*SharedStore, string) {
	t.Helper()
	path := t.TempDir() + "/shared-v1.json"
	store, err := OpenSharedStore(path)
	if err != nil {
		t.Fatal(err)
	}
	return store, path
}

func TestSharedController(t *testing.T) {
	alice := SharedActor{ID: "alice", Generation: "gen-a"}
	bob := SharedActor{ID: "bob", Generation: "gen-b"}

	t.Run("first admission establishes controller and persists", func(t *testing.T) {
		store, path := openSharedStore(t)
		controller, err := store.Admit("chat", alice, true)
		if err != nil {
			t.Fatal(err)
		}
		if controller.Actor != alice || controller.Epoch != 1 {
			t.Fatalf("first admission = %+v", controller)
		}
		reloaded, err := OpenSharedStore(path)
		if err != nil {
			t.Fatal(err)
		}
		persisted, ok := reloaded.Controller("chat")
		if !ok || persisted != controller {
			t.Fatalf("persisted controller = %+v %v, want %+v", persisted, ok, controller)
		}
	})

	t.Run("later foreign admission keeps the controller", func(t *testing.T) {
		store, _ := openSharedStore(t)
		if _, err := store.Admit("chat", alice, true); err != nil {
			t.Fatal(err)
		}
		controller, err := store.Admit("chat", bob, true)
		if err != nil {
			t.Fatal(err)
		}
		if controller.Actor != alice || controller.Epoch != 1 {
			t.Fatalf("foreign admission = %+v, want alice epoch 1", controller)
		}
	})

	t.Run("transfer requires authoritative quiescence", func(t *testing.T) {
		store, _ := openSharedStore(t)
		if _, err := store.Admit("chat", alice, true); err != nil {
			t.Fatal(err)
		}
		blocked := errors.New("turn active")
		if _, err := store.Transfer("chat", bob, func() error { return blocked }); !errors.Is(err, ErrSharedNotQuiescent) {
			t.Fatalf("busy transfer = %v, want ErrSharedNotQuiescent", err)
		}
		controller, ok := store.Controller("chat")
		if !ok || controller.Actor != alice || controller.Epoch != 1 {
			t.Fatalf("blocked transfer mutated state: %+v %v", controller, ok)
		}
		controller, err := store.Transfer("chat", bob, func() error { return nil })
		if err != nil {
			t.Fatal(err)
		}
		if controller.Actor != bob || controller.Epoch != 2 {
			t.Fatalf("quiescent transfer = %+v, want bob epoch 2", controller)
		}
	})

	t.Run("account generation replacement is a different authority", func(t *testing.T) {
		store, _ := openSharedStore(t)
		if _, err := store.Admit("chat", alice, true); err != nil {
			t.Fatal(err)
		}
		replacement := SharedActor{ID: "alice", Generation: "gen-a2"}
		if _, err := store.Publish("chat", replacement, 1, []SharedMessage{{Actor: "alice", Role: "user", Text: "stale"}}); !errors.Is(err, ErrSharedNotController) {
			t.Fatalf("replaced generation publish = %v, want ErrSharedNotController", err)
		}
	})

	t.Run("controller requires established actor and generation", func(t *testing.T) {
		store, _ := openSharedStore(t)
		if _, err := store.Admit("chat", SharedActor{}, true); !errors.Is(err, ErrSharedQuarantined) {
			t.Fatalf("identity-less admission = %v, want ErrSharedQuarantined", err)
		}
		if _, err := store.Admit("chat", SharedActor{ID: "alice"}, true); !errors.Is(err, ErrSharedQuarantined) {
			t.Fatalf("generation-less admission = %v, want ErrSharedQuarantined", err)
		}
	})
}

func TestSharedControllerQuiescenceMessages(t *testing.T) {
	store, _ := openSharedStore(t)
	alice := SharedActor{ID: "alice", Generation: "gen-a"}
	bob := SharedActor{ID: "bob", Generation: "gen-b"}
	if _, err := store.Admit("chat", alice, true); err != nil {
		t.Fatal(err)
	}
	_, err := store.Transfer("chat", bob, func() error { return errors.New("unfinished descendant running") })
	if err == nil || !strings.Contains(err.Error(), "unfinished descendant running") {
		t.Fatalf("quiescence detail lost: %v", err)
	}
}

func TestSharedSessionQuiescenceRejectsOutstandingWork(t *testing.T) {
	for _, test := range []struct {
		name string
		make func() *Session
	}{
		{name: "active turn", make: func() *Session { return &Session{promptInFlight: true} }},
		{name: "compaction", make: func() *Session { return &Session{compactionActive: true} }},
		{name: "pending approval", make: func() *Session { return &Session{pendingApprovals: []*pendingApproval{{}}} }},
		{name: "native queue", make: func() *Session { return &Session{engineQueue: EngineQueueSnapshot{PendingMessageCount: 1}} }},
		{name: "unfinished descendant", make: func() *Session { return &Session{taskDigest: &TaskDigest{RunningCount: 1}} }},
	} {
		t.Run(test.name, func(t *testing.T) {
			if err := test.make().SharedQuiescence(); !errors.Is(err, ErrSharedNotQuiescent) {
				t.Fatalf("quiescence = %v, want ErrSharedNotQuiescent", err)
			}
		})
	}
	if err := (&Session{}).SharedQuiescence(); err != nil {
		t.Fatalf("idle session = %v, want quiescent", err)
	}
}
