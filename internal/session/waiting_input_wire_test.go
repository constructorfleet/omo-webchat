package session_test

import "testing"

// User-facing waiting state must ride the shared live-session summary so the
// sidebar and background alert know about a pending ask even when the chat is
// not attached to a pane in this client.
func TestWaitingInputOnRESTAndActivityWS_whenApprovalIsPending(t *testing.T) {
	// Given an attached chat and an all-live activity subscription.
	f := newEvictedCountsFixture(t)
	conn, frames := f.openChat()
	writeEvictedCountsFrame(t, conn, map[string]any{"type": "sessions.subscribe", "mode": "all_live"})
	frames.next(t, "ack")
	initial := frames.next(t, "sessions.activity")
	if initial["waiting_for_input"] != false {
		t.Fatalf("initial waiting_for_input = %v, want false", initial["waiting_for_input"])
	}
	if row := f.liveRow(t); row["waiting_for_input"] != false {
		t.Fatalf("initial REST waiting_for_input = %v, want false", row["waiting_for_input"])
	}

	// When the engine asks the user a question.
	f.daemon.EmitSession(f.chat.SessionFile, map[string]any{
		"type": "extension_ui_request", "id": "ask-1", "method": "question",
		"questions": []any{map[string]any{"id": "q1", "question": "Which stack?"}},
	})
	waiting := frames.next(t, "sessions.activity")
	if waiting["waiting_for_input"] != true {
		t.Fatalf("pending WS waiting_for_input = %v, want true", waiting["waiting_for_input"])
	}
	if row := f.liveRow(t); row["waiting_for_input"] != true {
		t.Fatalf("pending REST waiting_for_input = %v, want true", row["waiting_for_input"])
	}

	// When the question resolves without an answer.
	f.daemon.EmitSession(f.chat.SessionFile, map[string]any{
		"type": "question_resolved", "id": "ask-1", "outcome": "timed_out",
	})
	resolved := frames.next(t, "sessions.activity")
	if resolved["waiting_for_input"] != false {
		t.Fatalf("resolved WS waiting_for_input = %v, want false", resolved["waiting_for_input"])
	}
	if row := f.liveRow(t); row["waiting_for_input"] != false {
		t.Fatalf("resolved REST waiting_for_input = %v, want false", row["waiting_for_input"])
	}

	// When the engine asks for an approval, the same shared flag turns on.
	f.daemon.EmitSession(f.chat.SessionFile, map[string]any{
		"type": "extension_ui_request", "id": "approve-1", "method": "confirm", "title": "Run the command?",
	})
	approvalWaiting := frames.next(t, "sessions.activity")
	if approvalWaiting["waiting_for_input"] != true {
		t.Fatalf("pending approval WS waiting_for_input = %v, want true", approvalWaiting["waiting_for_input"])
	}
	if row := f.liveRow(t); row["waiting_for_input"] != true {
		t.Fatalf("pending approval REST waiting_for_input = %v, want true", row["waiting_for_input"])
	}

	// When the user answers the approval, the flag clears.
	writeEvictedCountsFrame(t, conn, map[string]any{
		"type": "approval.respond", "sessionId": f.chat.ID, "id": "approve-1", "confirmed": true,
	})
	approvalResolved := frames.next(t, "sessions.activity")
	if approvalResolved["waiting_for_input"] != false {
		t.Fatalf("answered approval WS waiting_for_input = %v, want false", approvalResolved["waiting_for_input"])
	}
	if row := f.liveRow(t); row["waiting_for_input"] != false {
		t.Fatalf("answered approval REST waiting_for_input = %v, want false", row["waiting_for_input"])
	}
}
