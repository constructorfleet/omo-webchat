package session

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestAuthoritativeRuntimeCompletionRequiresTerminalRootWithoutDescendants(t *testing.T) {
	newEvent := func() map[string]any {
		return map[string]any{"lifecycle": map[string]any{
			"state": "done", "role": "root", "selfSettleEligible": true, "persisted": true,
			"epochSealed": true, "runActive": false, "interrupted": false, "completionId": "session:1",
			"waitingOn": map[string]any{"children": float64(0), "background": []any{}, "human": []any{}},
			"holds":     []any{},
		}}
	}

	if !authoritativeRuntimeCompletion(newEvent()) {
		t.Fatal("valid terminal root completion was rejected")
	}
	for name, mutate := range map[string]func(map[string]any){
		"not terminal":           func(l map[string]any) { l["state"] = "running" },
		"not root":               func(l map[string]any) { l["role"] = "child" },
		"not persisted":          func(l map[string]any) { l["persisted"] = false },
		"epoch not sealed":       func(l map[string]any) { l["epochSealed"] = false },
		"run still active":       func(l map[string]any) { l["runActive"] = true },
		"interrupted":            func(l map[string]any) { l["interrupted"] = true },
		"no completion identity": func(l map[string]any) { l["completionId"] = "" },
		"unfinished child":       func(l map[string]any) { l["waitingOn"].(map[string]any)["children"] = float64(1) },
		"background task": func(l map[string]any) {
			l["waitingOn"].(map[string]any)["background"] = []any{map[string]any{"id": "task"}}
		},
		"human wait":              func(l map[string]any) { l["waitingOn"].(map[string]any)["human"] = []any{"approval"} },
		"external hold":           func(l map[string]any) { l["holds"] = []any{"approval"} },
		"missing waiting details": func(l map[string]any) { delete(l, "waitingOn") },
	} {
		t.Run(name, func(t *testing.T) {
			event := newEvent()
			mutate(event["lifecycle"].(map[string]any))
			if authoritativeRuntimeCompletion(event) {
				t.Fatal("unsafe lifecycle event authorized cleanup")
			}
		})
	}
	if authoritativeRuntimeCompletion(map[string]any{"type": "run.done"}) {
		t.Fatal("run.done alone authorized cleanup")
	}
}

func TestSessionLifecycleCompletionInvokesRuntimeCallbackButRunDoneDoesNot(t *testing.T) {
	notifications := make(chan RuntimeCompletion, 1)
	manager := NewManager(Config{OnRuntimeTerminal: func(completion RuntimeCompletion) { notifications <- completion }})
	profile := workspaceruntime.Profile{Version: 1, WorkspaceID: "workspace", WorkspaceRoot: "/workspace",
		ChatID: "chat-terminal", Generation: "generation-one", ArtifactRoot: "/workspace/artifact",
		TaskStateRoot: "/workspace/state", DurableSessionDir: "/agent/sessions/chat-terminal", Mode: "isolated"}
	session := &Session{manager: manager, chatID: "chat-terminal", durableID: "session-native",
		sessionFile: "/agent/sessions/chat-terminal/session.jsonl", workspaceRuntime: &profile}
	manager.byChat[session.chatID] = session
	lifecycle, err := json.Marshal(map[string]any{
		"type": "session_lifecycle",
		"lifecycle": map[string]any{
			"seq": 1, "epoch": 2,
			"state": "done", "role": "root", "selfSettleEligible": true, "persisted": true,
			"epochSealed": true, "runActive": false, "interrupted": false, "completionId": "session:1",
			"waitingOn": map[string]any{"children": 0, "background": []any{}, "human": []any{}},
			"holds":     []any{},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	session.dispatch(&omorpc.Event{Type: "session_lifecycle", Raw: lifecycle})
	select {
	case completion := <-notifications:
		if completion.ChatID != "chat-terminal" || completion.SessionID != "session-native" ||
			completion.SessionFile != session.sessionFile || completion.CompletionID != "session:1" ||
			completion.LifecycleEpoch != 2 || completion.LifecycleSeq != 1 || completion.WorkspaceRuntime != profile {
			t.Fatalf("runtime completion = %+v", completion)
		}
		guard := manager.RuntimeCompletionGuard(completion)
		if guard == nil || !guard() {
			t.Fatal("current runtime completion guard was rejected")
		}
		manager.pendingOpen[session.chatID] = make(chan struct{})
		if guard() {
			t.Fatal("pending route open did not invalidate cleanup guard")
		}
		delete(manager.pendingOpen, session.chatID)
		session.lifecycleMu.Lock()
		session.runtimeLifecycleSeq++
		session.lifecycleMu.Unlock()
		if guard() {
			t.Fatal("stale lifecycle sequence still authorized cleanup")
		}
	default:
		t.Fatal("authoritative completion did not invoke callback")
	}

	session.dispatch(&omorpc.Event{Type: "run.done", Raw: json.RawMessage(`{"type":"run.done"}`)})
	select {
	case got := <-notifications:
		t.Fatalf("run.done invoked runtime cleanup for %+v", got)
	default:
	}
}

func TestManagerChatHasActiveWorkIncludesRecoveryAndChildObligations(t *testing.T) {
	manager := NewManager(Config{})
	for name, configure := range map[string]func(*Session){
		"provider run": func(s *Session) { s.providerRunActive = true },
		"recovery work": func(s *Session) {
			s.workAtLoss = true
		},
		"child task":         func(s *Session) { s.taskDigest = &TaskDigest{RunningCount: 1} },
		"activity hydration": func(s *Session) { s.activityHydrationPending = true },
		"abort operation":    func(s *Session) { s.abortInFlight = true },
		"external attachment": func(s *Session) {
			s.enrolledAttached = true
		},
		"main connection attachment": func(s *Session) {
			s.mainAttached = true
		},
		"pending approval": func(s *Session) {
			s.pendingApprovals = []*pendingApproval{{}}
		},
		"native queue count": func(s *Session) {
			s.engineQueue.PendingMessageCount = 1
		},
		"native ordered queue": func(s *Session) {
			s.engineQueue.Ordered = []omorpc.QueuedMessage{{Text: "queued"}}
		},
		"detached send": func(s *Session) {
			s.sendOwner = &sendOperationOwner{}
			s.sendOwner.activeDetached.Store(1)
		},
		"detached mutation": func(s *Session) {
			s.sendOwner = &sendOperationOwner{}
			s.sendOwner.detachedMutations = 1
		},
		"unresolved write": func(s *Session) {
			s.sendOwner = &sendOperationOwner{}
			s.sendOwner.unresolvedWriteCount.Store(1)
		},
		"uncertain send outcome": func(s *Session) {
			s.sendOwner = &sendOperationOwner{operations: map[sendOperationKey]sendOperation{
				{requestID: "uncertain"}: {err: ErrSendOutcomeUnknown},
			}}
		},
		"admitted send": func(s *Session) {
			s.sendOwner = &sendOperationOwner{operations: map[sendOperationKey]sendOperation{
				{requestID: "admitted"}: {phase: sendOperationAdmitted},
			}}
		},
		"retrying send": func(s *Session) {
			s.sendOwner = &sendOperationOwner{operations: map[sendOperationKey]sendOperation{
				{requestID: "retrying"}: {phase: sendOperationRetrying},
			}}
		},
	} {
		t.Run(name, func(t *testing.T) {
			session := &Session{manager: manager, chatID: "chat"}
			manager.byChat["chat"] = session
			session.lifecycleMu.Lock()
			configure(session)
			session.lifecycleMu.Unlock()
			if !manager.ChatHasActiveWork("chat") {
				t.Fatal("manager reported active work as quiescent")
			}
			delete(manager.byChat, "chat")
		})
	}
	quiescent := &Session{manager: manager, chatID: "chat", sendOwner: &sendOperationOwner{
		operations: map[sendOperationKey]sendOperation{
			{requestID: "completed"}: {phase: sendOperationTerminal},
		},
	}}
	manager.byChat["chat"] = quiescent
	if manager.ChatHasActiveWork("chat") {
		t.Fatal("quiescent chat reported active work")
	}
	delete(manager.byChat, "chat")
	if !manager.ChatHasActiveWork("missing") {
		t.Fatal("missing managed session was assumed quiescent")
	}
}

func TestManagerChatCleanupQuiescenceRequiresKnownSessionIdentity(t *testing.T) {
	manager := NewManager(Config{})
	state := manager.ChatCleanupState("chat", "durable", "/agent/session.jsonl")
	if state.Known || state.Quiescent {
		t.Fatalf("missing durable route state=%+v", state)
	}
	state = manager.ChatCleanupState("new-chat", "", "")
	if !state.Known || !state.Quiescent {
		t.Fatalf("never-opened chat state=%+v", state)
	}
	owner := &sendOperationOwner{}
	owner.activeDetached.Store(1)
	manager.operationOwners["new-chat"] = owner
	state = manager.ChatCleanupState("new-chat", "", "")
	if !state.Known || state.Quiescent {
		t.Fatalf("detached manager operation was assumed quiescent: %+v", state)
	}
	delete(manager.operationOwners, "new-chat")

	profile := workspaceruntime.Profile{Version: 1, WorkspaceID: "workspace", WorkspaceRoot: "/workspace",
		ChatID: "chat", Generation: "generation", ArtifactRoot: "/workspace/artifact",
		TaskStateRoot: "/workspace/state", DurableSessionDir: "/agent", Mode: "isolated"}
	session := &Session{manager: manager, chatID: "chat", durableID: "durable",
		sessionFile: "/agent/session.jsonl", workspaceRuntime: &profile, runtimeLifecycleEpoch: 3,
		runtimeLifecycleSeq: 9, runtimeCompletionID: "completion"}
	manager.byChat["chat"] = session
	state = manager.ChatCleanupState("chat", "durable", session.sessionFile)
	if !state.Known || !state.Quiescent || !state.Discardable || state.LifecycleEpoch != 3 || state.LifecycleSeq != 9 {
		t.Fatalf("live quiescent route state=%+v", state)
	}
	session.lifecycleMu.Lock()
	session.providerRunActive = true
	session.lifecycleMu.Unlock()
	state = manager.ChatCleanupState("chat", "durable", session.sessionFile)
	if !state.Known || state.Quiescent || !state.Discardable {
		t.Fatalf("active stoppable route state=%+v", state)
	}
	session.lifecycleMu.Lock()
	session.providerRunActive, session.enrolledAttached = false, true
	session.lifecycleMu.Unlock()
	state = manager.ChatCleanupState("chat", "durable", session.sessionFile)
	if !state.Known || state.Quiescent || state.Discardable {
		t.Fatalf("externally attached route was discardable: %+v", state)
	}
	session.lifecycleMu.Lock()
	session.enrolledAttached = false
	session.lifecycleMu.Unlock()
	state = manager.ChatCleanupState("chat", "other-durable", session.sessionFile)
	if state.Known || state.Quiescent {
		t.Fatalf("mismatched route identity state=%+v", state)
	}
	manager.pendingOpen["chat"] = make(chan struct{})
	state = manager.ChatCleanupState("chat", "durable", session.sessionFile)
	delete(manager.pendingOpen, "chat")
	if !state.Known || state.Quiescent {
		t.Fatalf("pending open was assumed quiescent: %+v", state)
	}
	manager.retiringByChat["chat"] = map[retiringRoute]struct{}{{route: "retiring"}: {}}
	state = manager.ChatCleanupState("chat", "durable", session.sessionFile)
	delete(manager.retiringByChat, "chat")
	if !state.Known || state.Quiescent {
		t.Fatalf("retiring route was assumed quiescent: %+v", state)
	}

	completion := RuntimeCompletion{ChatID: "chat", SessionID: "durable", SessionFile: session.sessionFile,
		CompletionID: "completion", LifecycleEpoch: 3, LifecycleSeq: 9,
		WorkspaceRuntime: profile}
	guard := manager.RuntimeCompletionGuard(completion)
	if guard == nil {
		t.Fatal("current completion guard was rejected")
	}
	manager.operationOwners[session.chatID] = &sendOperationOwner{operations: map[sendOperationKey]sendOperation{
		{requestID: "admitted"}: {phase: sendOperationAdmitted},
	}}
	if guard() {
		t.Fatal("unsettled manager-level send operation authorized cleanup")
	}
	delete(manager.operationOwners, session.chatID)
	if !guard() {
		t.Fatal("current completion guard was rejected")
	}
	delete(manager.byChat, "chat")
	state = manager.ChatCleanupState("chat", "durable", session.sessionFile)
	if state.Known || state.Quiescent {
		t.Fatalf("absent durable route was assumed quiescent: %+v", state)
	}
	state = manager.ChatCleanupState("chat", "different", session.sessionFile)
	if state.Known || state.Quiescent {
		t.Fatalf("absent route matched a different durable identity: %+v", state)
	}
}

func TestStopAndMutateGuardRechecksQuiescenceInsideChatFlight(t *testing.T) {
	manager := NewManager(Config{})
	session := &Session{manager: manager, chatID: "chat", durableID: "durable",
		sessionFile: "/agent/session.jsonl"}
	manager.byChat["chat"] = session
	queued := make(chan string, 1)
	manager.chats.onQueued = func(chatID string) { queued <- chatID }
	release, err := manager.EnterChat(context.Background(), "chat")
	if err != nil {
		t.Fatal(err)
	}

	mutated := false
	result := make(chan error, 1)
	go func() {
		result <- manager.StopAndMutateGuardedContext(context.Background(), "chat", func() error {
			state := manager.ChatCleanupStateInFlight("chat", "durable", session.sessionFile)
			if !state.Known || !state.Quiescent {
				return errors.New("chat became active before cleanup acquired its flight")
			}
			return nil
		}, func() error {
			mutated = true
			return nil
		})
	}()
	if chatID := <-queued; chatID != "chat" {
		t.Fatalf("queued cleanup for %q", chatID)
	}
	session.lifecycleMu.Lock()
	session.providerRunActive = true
	session.lifecycleMu.Unlock()
	release()

	if err := <-result; err == nil {
		t.Fatal("cleanup guard accepted work admitted while it waited")
	}
	if mutated {
		t.Fatal("cleanup mutation ran after quiescence changed")
	}
}
