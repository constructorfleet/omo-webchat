//go:build runtimeqa && linux

package wsbridge

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
	"github.com/lxzan/gws"
)

func TestRuntimeSharedActorHandoffOnSealedEngines(t *testing.T) {
	engineDir := os.Getenv("WORKSPACE_RUNTIME_ENGINE_DIR")
	fakeModel := os.Getenv("WORKSPACE_RUNTIME_FAKE_MODEL")
	if engineDir == "" || fakeModel == "" {
		t.Fatal("sealed engine and local fake-model fixture are required")
	}
	providerURL := startSharedFakeModel(t, fakeModel)
	h := newSharedExecutionHarnessWithEngine(t, engineDir, providerURL)
	aliceActor := session.SharedActor{ID: "alice", Generation: "g1"}
	bobActor := session.SharedActor{ID: "bob", Generation: "g1"}

	aliceConn, aliceFrames := h.connectActor(t, "alice")
	aliceFrames.timeout = 60 * time.Second
	writeClient(t, aliceConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	aliceReady := aliceFrames.next(t, "ready")
	aliceID, ok := aliceReady["piSessionId"].(string)
	if !ok || aliceID == "" {
		t.Fatalf("Alice did not open her native controller route: %#v", aliceReady)
	}
	aliceBinding, err := h.shared.BindingFor("shared-chat", aliceActor)
	if err != nil || aliceBinding.SessionID != aliceID || aliceBinding.SessionFile == "" {
		t.Fatalf("Alice native binding = %+v, %v", aliceBinding, err)
	}

	bobConn, bobFrames := h.connectActor(t, "bob")
	bobFrames.timeout = 60 * time.Second
	writeClient(t, bobConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	bobReady := bobFrames.next(t, "ready")
	if bobReady["piSessionId"] != nil {
		t.Fatalf("Bob observer attached Alice's native session: %#v", bobReady)
	}
	bobBinding, err := h.shared.BindingFor("shared-chat", bobActor)
	if err != nil || bobBinding.SessionFile != "" || bobBinding.SessionID != "" {
		t.Fatalf("Bob acquired native history before his first turn: %+v, %v", bobBinding, err)
	}

	barrier, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = barrier.Close() })
	barrierAddress := barrier.Addr().String()
	barrierHost, barrierPortText, err := net.SplitHostPort(barrierAddress)
	if err != nil {
		t.Fatal(err)
	}
	barrierPort, err := strconv.Atoi(barrierPortText)
	if err != nil {
		t.Fatal(err)
	}
	barrierProgram := `const net=require("node:net");const s=net.createConnection(` +
		`{host:` + strconv.Quote(barrierHost) + `,port:` + strconv.Itoa(barrierPort) + `}` +
		`);s.once("connect",()=>s.write("ready\n"));s.once("data",()=>s.end());`
	queueSharedFakeModelScript(t, providerURL, "alice-gated", "node -e "+strconv.Quote(barrierProgram))
	type acceptedBarrier struct {
		conn net.Conn
		err  error
	}
	accepted := make(chan acceptedBarrier, 1)
	go func() {
		conn, err := barrier.Accept()
		accepted <- acceptedBarrier{conn: conn, err: err}
	}()
	writeSharedPrompt(t, aliceConn, "alice-first", "alice-gated: Alice's first shared turn")
	awaitSharedPrompt(t, aliceFrames, "alice-first")
	var aliceToolConn net.Conn
	select {
	case result := <-accepted:
		if result.err != nil {
			t.Fatal(result.err)
		}
		aliceToolConn = result.conn
	case <-time.After(45 * time.Second):
		requests, requestErr := readSharedFakeModelRequests(providerURL)
		t.Fatalf("Alice's sealed engine did not enter the deterministic tool barrier: requests=%s err=%v", requests, requestErr)
	}
	t.Cleanup(func() { _ = aliceToolConn.Close() })
	if err := aliceToolConn.SetReadDeadline(time.Now().Add(30 * time.Second)); err != nil {
		t.Fatal(err)
	}
	readyLine, err := bufio.NewReader(aliceToolConn).ReadString('\n')
	if err != nil || readyLine != "ready\n" {
		t.Fatalf("Alice tool barrier signal = %q, %v", readyLine, err)
	}
	if err := aliceToolConn.SetReadDeadline(time.Time{}); err != nil {
		t.Fatal(err)
	}
	writeSharedPrompt(t, bobConn, "bob-revoked", "Bob's queued request before revocation")
	awaitSharedPrompt(t, bobFrames, "bob-revoked")
	queued := bobFrames.nextMatching(t, "shared.queue", 30*time.Second, func(frame map[string]any) bool {
		actions, _ := frame["actions"].([]any)
		for _, item := range actions {
			action, _ := item.(map[string]any)
			if action["requestId"] == "bob-revoked" && action["state"] == string(session.SharedActionQueued) {
				return true
			}
		}
		return false
	})
	queuedActions, _ := queued["actions"].([]any)
	if len(queuedActions) == 0 {
		t.Fatalf("Bob's active-turn request was not queued: %#v", queued)
	}
	queuedBobBinding, err := h.shared.BindingFor("shared-chat", bobActor)
	if err != nil || queuedBobBinding.SessionFile != "" || queuedBobBinding.SessionID != "" {
		t.Fatalf("Bob acquired native history before Alice's descendant settled: %+v, %v", queuedBobBinding, err)
	}
	if entries, err := os.ReadDir(h.sessionDirs["bob"]); err != nil || len(entries) != 0 {
		t.Fatalf("queued Bob action created native history before dispatch: %v %v", entries, err)
	}
	h.rolesMu.Lock()
	h.roles["bob"] = identity.RoleNone
	h.rolesMu.Unlock()
	if _, err := aliceToolConn.Write([]byte("release")); err != nil {
		t.Fatal(err)
	}
	aliceRevision := awaitSharedRevision(t, aliceFrames, 1)
	aliceController, revision, aliceProjection, ok := h.shared.Projection("shared-chat")
	if !ok || aliceController.Actor != aliceActor || revision != aliceRevision || !containsSharedText(aliceProjection, "Alice's first shared turn") {
		t.Fatalf("Alice published projection = controller:%+v revision:%d messages:%+v", aliceController, revision, aliceProjection)
	}
	for _, sharedRevision := range aliceProjection {
		for _, message := range sharedRevision.Messages {
			if strings.Contains(message.Text, barrierAddress) {
				t.Fatalf("private execution barrier leaked into shared history: %q", message.Text)
			}
		}
	}
	aliceFrames.nextMatching(t, "shared.queue", 45*time.Second, func(frame map[string]any) bool {
		actions, _ := frame["actions"].([]any)
		for _, item := range actions {
			action, _ := item.(map[string]any)
			if action["requestId"] == "bob-revoked" && action["state"] == string(session.SharedActionCancelled) {
				return true
			}
		}
		return false
	})
	cancelledActions := h.shared.Actions("shared-chat")
	if len(cancelledActions) != 2 || cancelledActions[1].State != session.SharedActionCancelled {
		t.Fatalf("revoked queued action was not cancelled: %+v", cancelledActions)
	}
	bobBinding, err = h.shared.BindingFor("shared-chat", bobActor)
	if err != nil || bobBinding.SessionFile != "" || bobBinding.SessionID != "" {
		t.Fatalf("revoked Bob opened his native history: %+v, %v", bobBinding, err)
	}
	if entries, err := os.ReadDir(h.sessionDirs["bob"]); err != nil || len(entries) != 0 {
		t.Fatalf("revoked Bob left native session files: %v %v", entries, err)
	}
	_ = aliceConn.WriteClose(1000, nil)
	_ = bobConn.WriteClose(1000, nil)

	h.rolesMu.Lock()
	h.roles["bob"] = identity.RoleEditor
	h.rolesMu.Unlock()
	bobReturnConn, bobReturnFrames := h.connectActor(t, "bob")
	bobReturnFrames.timeout = 60 * time.Second
	writeClient(t, bobReturnConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	if ready := bobReturnFrames.next(t, "ready"); ready["piSessionId"] != nil {
		t.Fatalf("reconnected Bob observer attached a session before its turn: %#v", ready)
	}
	writeSharedPrompt(t, bobReturnConn, "bob-revoked", "Bob's queued request before revocation")
	bobReturnFrames.nextMatching(t, "error", 30*time.Second, func(frame map[string]any) bool {
		return frame["requestId"] == "bob-revoked" && frame["code"] == "shared_action_revoked"
	})
	if binding, err := h.shared.BindingFor("shared-chat", bobActor); err != nil || binding.SessionFile != "" || binding.SessionID != "" {
		t.Fatalf("revoked request replay created Bob's native identity: %+v %v", binding, err)
	}
	// Reuse Alice's request ID to prove deduplication remains actor-scoped.
	modelWatch := registerSharedFakeModelWatch(t, providerURL, "row37-default")
	writeSharedPrompt(t, bobReturnConn, "alice-first", "Bob's shared turn")
	awaitSharedPrompt(t, bobReturnFrames, "alice-first")
	bobController := bobReturnFrames.nextMatching(t, "shared.controller", 30*time.Second, func(frame map[string]any) bool {
		return frame["actor"] == "bob"
	})
	if bobController["actor"] != bobActor.ID {
		t.Fatalf("controller transfer = %#v", bobController)
	}
	modelRequest, watchErr := awaitSharedFakeModelWatch(t, providerURL, modelWatch)
	if watchErr != nil {
		var state omorpc.SessionState
		stateErr := error(nil)
		var entries []map[string]string
		entryErr := error(nil)
		managerRun := session.RunSnapshot{}
		managerQuiescence := "session not found"
		if bobSession, ok := h.manager.Get("shared-chat"); ok {
			managerRun = bobSession.RunSnapshot()
			managerQuiescence = "quiescent"
			if err := bobSession.SharedQuiescence(); err != nil {
				managerQuiescence = err.Error()
			}
			ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
			response, callErr := h.clients["bob"].Call(ctx, omorpc.GetState{SessionID: bobSession.RoutingID()})
			cancel()
			stateErr = callErr
			if callErr == nil {
				stateErr = json.Unmarshal(response.Data, &state)
			}
			ctx, cancel = context.WithTimeout(t.Context(), 3*time.Second)
			response, entryErr = h.clients["bob"].Call(ctx, omorpc.GetEntries{SessionID: bobSession.RoutingID()})
			cancel()
			if entryErr == nil {
				var native struct {
					Entries []struct {
						ID         string `json:"id"`
						Type       string `json:"type"`
						CustomType string `json:"customType"`
					} `json:"entries"`
				}
				entryErr = json.Unmarshal(response.Data, &native)
				for _, entry := range native.Entries {
					entries = append(entries, map[string]string{"id": entry.ID, "type": entry.Type, "customType": entry.CustomType})
				}
			}
		}
		rawRequests, requestErr := readSharedFakeModelRequests(providerURL)
		var requests []sharedFakeModelRequest
		if requestErr == nil {
			requestErr = json.Unmarshal(rawRequests, &requests)
		}
		streaming, compacting := "unknown", "unknown"
		if state.IsStreaming != nil {
			streaming = strconv.FormatBool(*state.IsStreaming)
		}
		if state.IsCompacting != nil {
			compacting = strconv.FormatBool(*state.IsCompacting)
		}
		t.Fatalf("Bob provider request was not observed: %v; engine model=%s streaming=%s compacting=%s messages=%d pending=%d questions=%d state_err=%v manager_run=%+v quiescence=%s entries=%+v entries_err=%v actions=%+v prior_provider_requests=%+v request_err=%v pending_frames=%+v",
			watchErr, state.Model, streaming, compacting, state.MessageCount, state.PendingMessageCount, len(state.PendingQuestions),
			stateErr, managerRun, managerQuiescence, entries, entryErr, h.shared.Actions("shared-chat"), requests, requestErr, sharedFrameSummaries(bobReturnFrames))
	}
	if len(modelRequest) != 1 || len(modelRequest[0].MessageRoles) == 0 ||
		modelRequest[0].MessageRoles[len(modelRequest[0].MessageRoles)-1] != "user" {
		t.Fatalf("Bob's model request did not contain his prompt: %+v", modelRequest)
	}
	t.Logf("Bob's sealed engine reached the fake provider with message roles %v", modelRequest[0].MessageRoles)
	bobRevision := awaitSharedRevision(t, bobReturnFrames, aliceRevision+1)
	bobBinding, err = h.shared.BindingFor("shared-chat", bobActor)
	if err != nil || bobBinding.SessionID == "" || bobBinding.SessionFile == "" || bobBinding.AppliedRevision < aliceRevision {
		t.Fatalf("Bob native binding after handoff = %+v, %v", bobBinding, err)
	}
	if bobBinding.SessionID == aliceBinding.SessionID || bobBinding.SessionFile == aliceBinding.SessionFile ||
		filepath.Dir(bobBinding.SessionFile) != h.sessionDirs["bob"] {
		t.Fatalf("actor-native history was shared or placed outside Bob's root: Alice=%+v Bob=%+v", aliceBinding, bobBinding)
	}
	bobHistory, err := os.ReadFile(bobBinding.SessionFile)
	if err != nil || !strings.Contains(string(bobHistory), "webchat_shared_checkpoint_v1") ||
		!strings.Contains(string(bobHistory), "Alice's first shared turn") {
		t.Fatalf("Bob native history did not import Alice's published checkpoint: %s (%v)", bobHistory, err)
	}
	controller, currentRevision, projection, ok := h.shared.Projection("shared-chat")
	if !ok || controller.Actor != bobActor || currentRevision != bobRevision || !containsSharedText(projection, "Bob's shared turn") {
		t.Fatalf("Bob published projection = controller:%+v revision:%d messages:%+v", controller, currentRevision, projection)
	}
	bobSession, ok := h.manager.Get("shared-chat")
	if !ok {
		t.Fatal("Bob's native session is unavailable for compaction")
	}
	bobNativeEntries, err := h.clients["bob"].Call(t.Context(), omorpc.GetEntries{SessionID: bobSession.RoutingID()})
	if err != nil {
		t.Fatal(err)
	}
	checkpointEntryID := sharedCheckpointEntryID(t, bobNativeEntries, aliceRevision)
	if checkpointEntryID == "" {
		t.Fatal("Bob's native transcript has no mapping for Alice's checkpoint")
	}
	compactionFrames := &runtimeQAFrameSubscriber{frames: make(chan session.Frame, 32)}
	detachCompaction := bobSession.Attach(compactionFrames)
	defer detachCompaction()
	writeClient(t, bobReturnConn, map[string]any{"type": "chat.compact", "sessionId": "shared-chat"})
	if started := compactionFrames.next(t, session.FrameCompactionStart, 120*time.Second); started.Data.(session.CompactionInfo).Phase != "manual" {
		t.Fatalf("native compaction start = %+v", started.Data)
	}
	compactionDone := compactionFrames.next(t, session.FrameCompactionDone, 120*time.Second)
	if info := compactionDone.Data.(session.CompactionInfo); info.Error != "" {
		t.Fatalf("native Bob compaction failed: %s", info.Error)
	}
	bobReturnFrames.nextMatching(t, "ack", 120*time.Second, func(frame map[string]any) bool {
		return frame["command"] == "chat.compact"
	})
	bobNativeEntries, err = h.clients["bob"].Call(t.Context(), omorpc.GetEntries{SessionID: bobSession.RoutingID()})
	if err != nil {
		t.Fatal(err)
	}
	if !hasNativeCompactionEntry(t, bobNativeEntries) {
		t.Fatal("Bob's native session has no compaction entry after chat.compact acknowledgement")
	}
	if got := sharedCheckpointEntryID(t, bobNativeEntries, aliceRevision); got != checkpointEntryID {
		t.Fatalf("native compaction changed Alice's checkpoint mapping: before=%q after=%q", checkpointEntryID, got)
	}

	aliceReturnConn, aliceReturnFrames := h.connectActor(t, "alice")
	aliceReturnFrames.timeout = 60 * time.Second
	writeClient(t, aliceReturnConn, map[string]any{"type": "chat.create", "wsId": "ws-shared", "chatId": "shared-chat"})
	aliceReturnReady := aliceReturnFrames.next(t, "ready")
	if aliceReturnReady["piSessionId"] != nil {
		t.Fatalf("reconnected Alice inherited Bob's native controller route: %#v", aliceReturnReady)
	}
	writeSharedPrompt(t, aliceReturnConn, "alice-return", "Alice returns to the shared conversation")
	awaitSharedPrompt(t, aliceReturnFrames, "alice-return")
	returnedController := aliceReturnFrames.nextMatching(t, "shared.controller", 30*time.Second, func(frame map[string]any) bool {
		return frame["actor"] == "alice"
	})
	if returnedController["actor"] != aliceActor.ID {
		t.Fatalf("return controller transfer = %#v", returnedController)
	}
	finalRevision := awaitSharedRevision(t, aliceReturnFrames, bobRevision+1)
	restoredAlice, err := h.shared.BindingFor("shared-chat", aliceActor)
	if err != nil || restoredAlice.SessionID != aliceBinding.SessionID || restoredAlice.SessionFile != aliceBinding.SessionFile ||
		restoredAlice.AppliedRevision < bobRevision {
		t.Fatalf("Alice did not resume her original native identity and import missing revisions: before=%+v after=%+v err=%v", aliceBinding, restoredAlice, err)
	}
	aliceHistory, err := os.ReadFile(restoredAlice.SessionFile)
	if err != nil || strings.Count(string(aliceHistory), "webchat_shared_checkpoint_v1") != 1 {
		t.Fatalf("Alice's returned native history has duplicate or missing checkpoint mappings: %v", err)
	}
	replayed, err := h.clients["bob"].ImportSharedCheckpoint(
		t.Context(), realSharedRuntimeProfile(h, bobActor), bobBinding.SessionFile, bobBinding.SessionID, false,
		checkpointForSharedRevision(aliceProjection[0]),
	)
	if err != nil || replayed.EntryID != checkpointEntryID {
		t.Fatalf("post-compaction checkpoint replay changed its entry identity: %+v, %v", replayed, err)
	}
	controller, currentRevision, projection, ok = h.shared.Projection("shared-chat")
	if !ok || controller.Actor != aliceActor || currentRevision != finalRevision || !containsSharedText(projection, "Alice returns to the shared conversation") {
		t.Fatalf("return projection = controller:%+v revision:%d messages:%+v", controller, currentRevision, projection)
	}
	actions := h.shared.Actions("shared-chat")
	if len(actions) != 4 || actions[0].Actor != aliceActor || actions[1].Actor != bobActor ||
		actions[2].Actor != bobActor || actions[3].Actor != aliceActor ||
		actions[0].RequestID != "alice-first" || actions[2].RequestID != actions[0].RequestID ||
		actions[0].State != session.SharedActionSettled || actions[1].State != session.SharedActionCancelled ||
		actions[2].State != session.SharedActionSettled || actions[3].State != session.SharedActionSettled {
		t.Fatalf("Alice-Bob-Alice shared actions = %+v", actions)
	}
	evidence := os.Getenv("WORKSPACE_RUNTIME_QA_EVIDENCE")
	if evidence == "" {
		t.Fatal("contained shared actor evidence path required")
	}
	if err := os.MkdirAll(evidence, 0o700); err != nil {
		t.Fatal(err)
	}
	artifactIDs := make(map[string]string, 2)
	for actor, client := range h.clients {
		info := client.ProtocolInfo()
		if info == nil || info.RuntimeIdentity == nil {
			t.Fatalf("%s engine has no sealed runtime identity", actor)
		}
		artifactIDs[actor] = info.RuntimeIdentity.ArtifactID
	}
	receipt, err := json.MarshalIndent(map[string]any{
		"sharedCWD": h.workspace, "engineArtifacts": artifactIDs,
		"aliceInitial": aliceBinding, "bobAfterHandoff": bobBinding, "aliceAfterReturn": restoredAlice,
		"aliceRevision": aliceRevision, "bobRevision": bobRevision, "finalRevision": finalRevision,
		"actions": actions,
	}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(evidence, "sealed-actor-handoff.json"), append(receipt, '\n'), 0o600); err != nil {
		t.Fatal(err)
	}
}

func queueSharedFakeModelScript(t *testing.T, baseURL, id, command string) {
	t.Helper()
	payload, err := json.Marshal(map[string]string{
		"id": id, "summary": "Wait at the node21 shared-action barrier", "command": command,
		"marker": "shared-action-barrier", "completion": "Alice's first shared turn completed",
	})
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequestWithContext(t.Context(), http.MethodPost, baseURL+"/__script", bytes.NewReader(payload))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("content-type", "application/json")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusAccepted {
		t.Fatalf("fake-model script registration status = %d", response.StatusCode)
	}
}

func readSharedFakeModelRequests(baseURL string) ([]byte, error) {
	response, err := http.Get(baseURL + "/__requests")
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	return io.ReadAll(response.Body)
}

type sharedFakeModelRequest struct {
	ScriptID     string   `json:"scriptId"`
	MessageRoles []string `json:"messageRoles"`
}

func registerSharedFakeModelWatch(t *testing.T, baseURL, scriptID string) string {
	t.Helper()
	body, err := json.Marshal(map[string]any{"scriptId": scriptID, "count": 1})
	if err != nil {
		t.Fatal(err)
	}
	request, err := http.NewRequestWithContext(t.Context(), http.MethodPost, baseURL+"/__watch", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("content-type", "application/json")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusAccepted {
		t.Fatalf("fake-model watch registration status = %d", response.StatusCode)
	}
	var result struct {
		ID string `json:"watchId"`
	}
	if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if result.ID == "" {
		t.Fatal("fake-model watch registration returned no ID")
	}
	return result.ID
}

func awaitSharedFakeModelWatch(t *testing.T, baseURL, watchID string) ([]sharedFakeModelRequest, error) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"/__watch/"+watchID, nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("fake-model watch status = %d", response.StatusCode)
	}
	var requests []sharedFakeModelRequest
	if err := json.NewDecoder(response.Body).Decode(&requests); err != nil {
		return nil, err
	}
	return requests, nil
}

func writeSharedPrompt(t *testing.T, conn *gws.Conn, requestID, message string) {
	t.Helper()
	writeClient(t, conn, map[string]any{
		"type": "chat.send", "sessionId": "shared-chat", "requestId": requestID,
		"run": map[string]any{"kind": "prompt", "message": message},
	})
}

func awaitSharedPrompt(t *testing.T, frames *collector, requestID string) {
	t.Helper()
	frames.nextMatching(t, "ack", 45*time.Second, func(frame map[string]any) bool {
		return frame["requestId"] == requestID
	})
}

func awaitSharedRevision(t *testing.T, frames *collector, minimum int) int {
	t.Helper()
	frame := frames.nextMatching(t, "shared.projection", 60*time.Second, func(frame map[string]any) bool {
		revision, ok := frame["revision"].(float64)
		return ok && int(revision) >= minimum
	})
	return int(frame["revision"].(float64))
}

func containsSharedText(revisions []session.SharedRevision, needle string) bool {
	for _, revision := range revisions {
		for _, message := range revision.Messages {
			if strings.Contains(message.Text, needle) {
				return true
			}
		}
	}
	return false
}

func sharedFrameSummaries(frames *collector) []map[string]string {
	frames.mu.Lock()
	rawFrames := append([]json.RawMessage(nil), frames.frames...)
	frames.mu.Unlock()
	result := make([]map[string]string, 0, len(rawFrames))
	for _, raw := range rawFrames {
		var frame struct {
			Type      string `json:"type"`
			Code      string `json:"code"`
			Command   string `json:"command"`
			RequestID string `json:"requestId"`
		}
		if err := json.Unmarshal(raw, &frame); err != nil {
			continue
		}
		result = append(result, map[string]string{
			"type": frame.Type, "code": frame.Code, "command": frame.Command, "requestId": frame.RequestID,
		})
	}
	return result
}

func realSharedRuntimeProfile(h *sharedExecutionHarness, actor session.SharedActor) *workspaceruntime.Profile {
	chatRoot := filepath.Join(h.workspace, ".omo", "webchat-runtime", "v1", actor.ID, "shared-chat")
	return &workspaceruntime.Profile{
		Version: 1, WorkspaceID: "ws-shared", WorkspaceRoot: h.workspace, ChatID: "shared-chat",
		Generation: actor.Generation, ArtifactRoot: filepath.Join(chatRoot, "generations", actor.Generation),
		TaskStateRoot: filepath.Join(chatRoot, "state"), DurableSessionDir: h.sessionDirs[actor.ID], Mode: "shared",
	}
}

func checkpointForSharedRevision(revision session.SharedRevision) omorpc.SharedCheckpoint {
	messages := make([]omorpc.SharedCheckpointMessage, len(revision.Messages))
	for i, message := range revision.Messages {
		media := make([]omorpc.SharedCheckpointMedia, len(message.Media))
		for j, item := range message.Media {
			media[j] = omorpc.SharedCheckpointMedia{Data: item.Data, MimeType: item.MimeType}
		}
		messages[i] = omorpc.SharedCheckpointMessage{
			Actor: message.Actor, Role: message.Role, Text: message.Text, Media: media,
		}
	}
	return omorpc.SharedCheckpoint{ChatID: "shared-chat", Revision: revision.Revision, Messages: messages}
}

func sharedCheckpointEntryID(t *testing.T, response *omorpc.Response, revision int) string {
	t.Helper()
	var data struct {
		Entries []struct {
			ID         string `json:"id"`
			Type       string `json:"type"`
			CustomType string `json:"customType"`
			Details    struct {
				ChatID   string `json:"chatId"`
				Revision int    `json:"revision"`
			} `json:"details"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(response.Data, &data); err != nil {
		t.Fatal(err)
	}
	for _, entry := range data.Entries {
		if entry.Type == "custom_message" && entry.CustomType == "webchat_shared_checkpoint_v1" &&
			entry.Details.ChatID == "shared-chat" && entry.Details.Revision == revision {
			return entry.ID
		}
	}
	return ""
}

type runtimeQAFrameSubscriber struct {
	frames chan session.Frame
}

func (s *runtimeQAFrameSubscriber) Deliver(frame session.Frame) {
	if frame.Kind != session.FrameCompactionStart && frame.Kind != session.FrameCompactionDone {
		return
	}
	select {
	case s.frames <- frame:
	default:
	}
}

func (*runtimeQAFrameSubscriber) Cancel() error { return nil }

func (s *runtimeQAFrameSubscriber) next(t *testing.T, kind session.FrameKind, timeout time.Duration) session.Frame {
	t.Helper()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		select {
		case frame := <-s.frames:
			if frame.Kind == kind {
				return frame
			}
		case <-timer.C:
			t.Fatalf("timed out waiting for native session frame %q", kind)
		}
	}
}

func hasNativeCompactionEntry(t *testing.T, response *omorpc.Response) bool {
	t.Helper()
	var data struct {
		Entries []struct {
			Type string `json:"type"`
		} `json:"entries"`
	}
	if err := json.Unmarshal(response.Data, &data); err != nil {
		t.Fatal(err)
	}
	for _, entry := range data.Entries {
		if entry.Type == "compaction" {
			return true
		}
	}
	return false
}

func startSharedFakeModel(t *testing.T, script string) string {
	t.Helper()
	ctx, cancel := context.WithCancel(t.Context())
	cmd := exec.CommandContext(ctx, "/usr/local/bin/node", script, "0", "127.0.0.1")
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		cancel()
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	ready := make(chan struct {
		url string
		err error
	}, 1)
	go func() {
		line, err := bufio.NewReader(stdout).ReadString('\n')
		if err != nil {
			ready <- struct {
				url string
				err error
			}{err: err}
			return
		}
		var response struct {
			Listening string `json:"listening"`
		}
		err = json.Unmarshal([]byte(line), &response)
		ready <- struct {
			url string
			err error
		}{url: response.Listening, err: err}
	}()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			if cmd.Process != nil {
				_ = cmd.Process.Kill()
			}
			<-done
		}
	})
	select {
	case result := <-ready:
		if result.err != nil || result.url == "" {
			t.Fatalf("fake model did not publish its listening endpoint: %q %v", result.url, result.err)
		}
		return result.url
	case err := <-done:
		t.Fatalf("fake model exited before readiness: %v", err)
	case <-time.After(30 * time.Second):
		t.Fatal("fake model readiness deadline")
	}
	return ""
}

func waitForController(t *testing.T, frames *collector, actor string) {
	t.Helper()
	frame := frames.nextMatching(t, "shared.controller", 30*time.Second, func(frame map[string]any) bool {
		return frame["actor"] == actor
	})
	if frame["actor"] != actor {
		t.Fatalf("shared controller frame = %#v, want %q", frame, actor)
	}
}
