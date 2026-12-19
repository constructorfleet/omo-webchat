package engines

import (
	"context"
	"errors"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

// TestSharedActorRouting proves every admitted shared action resolves the
// authenticated actor's own engine through Pool.Acquire: the controller
// returned by the shared store decides, and EngineOwner/CreatedBy are never
// consulted or rewritten for shared chats.
func TestSharedActorRouting(t *testing.T) {
	h := newPoolHarness(t, 4)
	chats := map[string]cursorstore.Chat{
		"shared":    {ID: "shared", WorkspaceID: "ws", Mode: cursorstore.ChatModeShared, CreatedBy: "alice"},
		"isolated":  {ID: "isolated", WorkspaceID: "ws", Mode: cursorstore.ChatModeIsolated, CreatedBy: "alice"},
		"takeover":  {ID: "takeover", WorkspaceID: "ws", Mode: cursorstore.ChatModeIsolated, CreatedBy: "alice", EngineOwner: "carol"},
		"unclaimed": {ID: "unclaimed", WorkspaceID: "ws", Mode: cursorstore.ChatModeShared, CreatedBy: "alice"},
	}
	controllers := map[string]string{"shared": "bob"}
	getChat := func(chatID string) (cursorstore.Chat, error) { return chats[chatID], nil }
	actorFor := func(_ context.Context, chatID string) (string, error) { return controllers[chatID], nil }
	resolve := h.pool.SessionActors(getChat, actorFor)

	t.Run("shared chat acquires the controller actor's engine", func(t *testing.T) {
		engine, err := resolve(context.Background(), "shared")
		if err != nil {
			t.Fatal(err)
		}
		defer engine.Release()
		if engine.Client != h.launcher.clients["omo-u-bob"] {
			t.Fatalf("shared chat resolved %p, want bob's engine", engine.Client)
		}
		if chats["shared"].EngineOwner != "" {
			t.Fatal("resolution rewrote EngineOwner")
		}
	})

	t.Run("controller transfer reroutes to the new actor", func(t *testing.T) {
		controllers["shared"] = "alice"
		engine, err := resolve(context.Background(), "shared")
		if err != nil {
			t.Fatal(err)
		}
		defer engine.Release()
		if engine.Client != h.launcher.clients["omo-u-alice"] {
			t.Fatalf("transferred chat resolved %p, want alice's engine", engine.Client)
		}
	})

	t.Run("shared chat without a controller never falls back to the creator", func(t *testing.T) {
		_, err := resolve(context.Background(), "unclaimed")
		if !errors.Is(err, ErrOwnerRequired) {
			t.Fatalf("controller-less shared chat = %v, want ErrOwnerRequired", err)
		}
		if engine := h.launcher.clients["omo-u-alice"]; engine == nil {
			t.Fatal("expected alice's engine from the transfer case only")
		}
	})

	t.Run("isolated chats keep owner routing", func(t *testing.T) {
		engine, err := resolve(context.Background(), "isolated")
		if err != nil {
			t.Fatal(err)
		}
		defer engine.Release()
		if engine.Client != h.launcher.clients["omo-u-alice"] {
			t.Fatalf("isolated chat resolved %p, want alice's engine", engine.Client)
		}
		engine, err = resolve(context.Background(), "takeover")
		if err != nil {
			t.Fatal(err)
		}
		defer engine.Release()
		if engine.Client != h.launcher.clients["omo-u-carol"] {
			t.Fatalf("takeover chat resolved %p, want carol's engine", engine.Client)
		}
	})

	t.Run("local creator without controller is refused", func(t *testing.T) {
		chats["legacy"] = cursorstore.Chat{ID: "legacy", WorkspaceID: "ws", Mode: cursorstore.ChatModeIsolated}
		if _, err := resolve(context.Background(), "legacy"); !errors.Is(err, ErrOwnerRequired) {
			t.Fatalf("local isolated chat = %v, want ErrOwnerRequired", err)
		}
	})
}
