package api

import (
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/sendqueue"
)

func TestFrameAuthorization_queue_rechecks_actor_before_dispatch(t *testing.T) {
	for _, tc := range []struct {
		name, author   string
		shared, revoke bool
	}{
		{"another private actor", "owner", false, false},
		{"shared without checkpoint", "editor", true, false},
		{"removed project access", "editor", false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// Given: a persisted pending delivery and an idle route.
			f := newWSAuthzFixture(t)
			f.server.cfg.MultiUser = true
			chat, err := f.cursors.GetChat("chat-editor")
			if err != nil {
				t.Fatal(err)
			}
			chat.Mode = cursorstore.ChatModeIsolated
			if err := f.cursors.UpdateChat(chat); err != nil {
				t.Fatal(err)
			}
			conn, frames := f.connect(t, "editor")
			if got := f.create(t, conn, frames, chat.ID); got != "ready" {
				t.Fatalf("attach = %s", got)
			}
			writeActivityE2EFrame(t, conn, map[string]any{"type": "chat.stats", "sessionId": chat.ID})
			frames.next(t, "stats")
			chat, err = f.cursors.GetChat(chat.ID)
			if err != nil {
				t.Fatal(err)
			}
			if tc.shared {
				chat.Mode = cursorstore.ChatModeShared
				if err := f.cursors.UpdateChat(chat); err != nil {
					t.Fatal(err)
				}
			}
			if tc.revoke {
				if err := f.identities.DeleteGrant("ws-matrix", "user:editor"); err != nil {
					t.Fatal(err)
				}
			}
			if _, _, err := f.server.queue.Append(chat.ID, sendqueue.Item{Text: "pending", AuthorID: tc.author, RequestID: "queued"}); err != nil {
				t.Fatal(err)
			}
			live, ok := f.server.manager.Get(chat.ID)
			if !ok {
				t.Fatal("route was not published")
			}
			done := make(chan struct{})
			// When: settlement dispatches through the real bridge queue path.
			f.bridge.SessionRunSettled(chat.ID, live)
			f.server.manager.EnqueueChat(chat.ID, func() { close(done) })
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				t.Fatal("queue dispatch did not complete")
			}
			// Then: nothing executed, and the user's pending work remains queued.
			snapshot := f.server.queue.Snapshot(chat.ID)
			if f.daemon.RequestCount(omorpc.CmdPrompt) != 0 || len(snapshot.Items) != 1 || snapshot.Dispatching != nil {
				t.Fatalf("prompts=%d queue=%+v", f.daemon.RequestCount(omorpc.CmdPrompt), snapshot)
			}
		})
	}
}
