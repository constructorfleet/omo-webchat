package session

import (
	"context"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
)

func TestInRunCommandInvocationDoesNotEndTheActiveRun(t *testing.T) {
	d := newDaemon(t)
	client := dial(t, d)
	mgr := testManager(t, client, newMemStore(), 64)
	sub := newRecorder(64)
	s, _, _ := acquire(t, mgr, testChat{id: "in-run-command", cwd: t.TempDir()}, sub)
	sub.next(t)

	if err := s.SendPrompt(context.Background(), "work", nil); err != nil {
		t.Fatal(err)
	}
	injectEvent(t, s, map[string]any{"type": "agent_start"})
	sub.await(t, FrameRunStarted)

	sendCommand := func(requestID string) <-chan error {
		t.Helper()
		done := make(chan error, 1)
		if err := s.SendCommandDetachedWithRequestIDAndCompletion(context.Background(), "/claude-account", nil, requestID, func(err error) { done <- err }); err != nil {
			t.Fatal(err)
		}
		return done
	}
	awaitCompletion := func(done <-chan error) {
		t.Helper()
		select {
		case err := <-done:
			if err != nil {
				t.Fatalf("command completion = %v", err)
			}
		case <-time.After(testTimeout):
			t.Fatal("command response never completed")
		}
	}

	// omo emits the invocation before the command's response.
	releaseCommand := d.BlockHandler(omorpc.CmdPrompt)
	done := sendCommand("command")
	if !d.AwaitRequestCount(omorpc.CmdPrompt, 2, testTimeout) {
		t.Fatal("command prompt was not written")
	}
	if got := d.LastRequest(omorpc.CmdPrompt)["streamingBehavior"]; got != omorpc.StreamingFollowUp {
		t.Fatalf("command streamingBehavior = %v, want %q", got, omorpc.StreamingFollowUp)
	}
	injectEvent(t, s, map[string]any{"type": "command_invocation", "command": map[string]any{"source": "extension"}})
	releaseCommand()
	awaitCompletion(done)
	if got := sub.drain(); counts(got)[FrameRunDone] != 0 {
		t.Fatalf("in-run command ended the active run: %+v", got)
	}
	if !s.RunSnapshot().Streaming {
		t.Fatal("in-run command cleared the active run")
	}

	// A response with no invocation (the text was not a command after all)
	// must not leave a pending invocation behind for a later local command.
	awaitCompletion(sendCommand("not-a-command"))
	injectEvent(t, s, map[string]any{"type": "agent_settled", "reason": "end_turn"})
	sub.await(t, FrameRunDone)

	if err := s.SendPrompt(context.Background(), "/local", nil); err != nil {
		t.Fatal(err)
	}
	injectEvent(t, s, map[string]any{"type": "command_invocation", "command": map[string]any{"source": "extension"}})
	if _, finished := sub.await(t, FrameRunDone); finished.Data.(RunInfo).Reason != "local_command" {
		t.Fatalf("idle command terminal = %+v, want local_command", finished)
	}
}
