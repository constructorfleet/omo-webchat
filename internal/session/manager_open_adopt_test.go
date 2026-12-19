package session

// A resume whose caller left (the browser switched chats or reloaded) keeps
// running in the engine. When it answers late, the opened route is parked
// for the chat instead of closed, so the next visit adopts it rather than
// paying the whole resume again. A route nobody comes back for is closed
// after IdleAfter, the same budget an unwatched session gets.

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc/omorpctest"
)

func newAdoptManager(t *testing.T, client *omorpc.Client, store CursorStore, idleAfter time.Duration) *Manager {
	t.Helper()
	m := NewManager(Config{
		Client:            client,
		Store:             store,
		QueueSize:         64,
		RetryAttempts:     3,
		RetryBackoff:      time.Millisecond,
		CloseTimeout:      25 * time.Millisecond,
		OpenRecoveryAfter: testTimeout,
		IdleAfter:         idleAfter,
	})
	t.Cleanup(func() { _ = m.CloseAll(context.Background()) })
	return m
}

func seedResume(t *testing.T, store *memCursorStore, chatID string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), chatID+"-resume.jsonl")
	if err := store.SaveCursor(context.Background(), chatID, Cursor{SessionFile: path}); err != nil {
		t.Fatalf("seed cursor: %v", err)
	}
	return path
}

func TestAbandonedResumeIsAdoptedByTheNextVisit(t *testing.T) {
	d := newDaemon(t)
	client := dial(t, d)
	store := newMemStore()
	path := seedResume(t, store, "a")
	mgr := newAdoptManager(t, client, store, time.Hour)
	chat := testChat{id: "a", cwd: t.TempDir()}

	abandonFinishedResume(t, d, mgr, chat, path)

	sub := newRecorder(16)
	select {
	case err := <-retryAcquire(t, mgr, chat, sub):
		if err != nil {
			t.Fatalf("revisit acquire: %v", err)
		}
	case <-time.After(testTimeout):
		t.Fatal("revisit acquire did not settle")
	}
	if got := d.RequestCount(omorpc.CmdOpenSession); got != 1 {
		t.Fatalf("open_session requests = %d, want 1: the revisit must adopt the finished resume, not reopen", got)
	}
	if got := d.RequestCount(omorpc.CmdCloseSession); got != 0 {
		t.Fatalf("close_session requests = %d, want 0: the finished resume was thrown away", got)
	}
	s, ok := mgr.Get(chat.id)
	if !ok || s.SessionFile() != path {
		t.Fatalf("revisit session = (%v, ok=%v), want resume of %q", s, ok, path)
	}
	if live := d.LiveSessions(); len(live) != 1 || live[0] != path {
		t.Fatalf("live provider routes = %v, want exactly %q", live, path)
	}
}

func TestRevisitDuringSlowResumeWaitsForItInsteadOfReopening(t *testing.T) {
	d := newDaemon(t)
	client := dial(t, d)
	store := newMemStore()
	path := seedResume(t, store, "a")
	mgr := newAdoptManager(t, client, store, time.Hour)
	chat := testChat{id: "a", cwd: t.TempDir()}

	release := d.BlockHandlerForPath(omorpc.CmdOpenSession, path)
	defer release()
	budgetedAcquire(t, mgr, chat, 60*time.Millisecond)

	revisit := retryAcquire(t, mgr, chat, newRecorder(16))
	release()
	select {
	case err := <-revisit:
		if err != nil {
			t.Fatalf("revisit acquire: %v", err)
		}
	case <-time.After(testTimeout):
		t.Fatal("revisit acquire did not settle")
	}
	if got := d.RequestCount(omorpc.CmdOpenSession); got != 1 {
		t.Fatalf("open_session requests = %d, want 1: the revisit must take over the running resume", got)
	}
	if got := d.RequestCount(omorpc.CmdCloseSession); got != 0 {
		t.Fatalf("close_session requests = %d, want 0", got)
	}
}

func abandonFinishedResume(t *testing.T, d *omorpctest.Daemon, mgr *Manager, chat testChat, path string) {
	t.Helper()
	release := d.BlockHandlerForPath(omorpc.CmdOpenSession, path)
	defer release()
	budgetedAcquire(t, mgr, chat, 60*time.Millisecond)
	release()
	awaitOpenFenceReleased(t, mgr, chat.id, "the abandoned resume")
}

func TestUnclaimedParkedResumeClosesAfterIdleAfter(t *testing.T) {
	d := newDaemon(t)
	client := dial(t, d)
	store := newMemStore()
	path := seedResume(t, store, "a")
	mgr := newAdoptManager(t, client, store, time.Second)

	abandonFinishedResume(t, d, mgr, testChat{id: "a", cwd: t.TempDir()}, path)
	if live := d.LiveSessions(); !containsPath(live, path) {
		t.Fatalf("finished resume closed before anyone could come back: live = %v", live)
	}
	if !d.AwaitCloseCount(1, testTimeout) {
		t.Fatal("unclaimed parked resume was never closed")
	}
	if live := d.LiveSessions(); containsPath(live, path) {
		t.Fatalf("unclaimed parked resume still live after IdleAfter: %v", live)
	}
}

func TestCloseAllClosesParkedResume(t *testing.T) {
	d := newDaemon(t)
	client := dial(t, d)
	store := newMemStore()
	path := seedResume(t, store, "a")
	mgr := newAdoptManager(t, client, store, time.Hour)

	abandonFinishedResume(t, d, mgr, testChat{id: "a", cwd: t.TempDir()}, path)
	if err := mgr.CloseAll(context.Background()); err != nil {
		t.Fatalf("CloseAll: %v", err)
	}
	if got := d.RequestCount(omorpc.CmdCloseSession); got != 1 {
		t.Fatalf("close_session requests after CloseAll = %d, want the parked route closed once", got)
	}
	if live := d.LiveSessions(); containsPath(live, path) {
		t.Fatalf("parked resume survived CloseAll: %v", live)
	}
}
