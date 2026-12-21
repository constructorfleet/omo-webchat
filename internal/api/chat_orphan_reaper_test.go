package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

type fakeOrphanProcessControl struct {
	snapshot session.ProcessSnapshot
	calls    []string
	results  map[string]session.ProcessTermination
	err      error
}

func (f *fakeOrphanProcessControl) Processes(context.Context) (session.ProcessSnapshot, error) {
	return f.snapshot, f.err
}

func (f *fakeOrphanProcessControl) TerminateProcesses(_ context.Context, ownerSessionID, processID string) (session.ProcessTermination, error) {
	f.calls = append(f.calls, ownerSessionID+"/"+processID)
	return f.results[ownerSessionID], nil
}

func TestReapProcessTreeTerminatesOnlyOwnersWithRunningProcesses(t *testing.T) {
	control := &fakeOrphanProcessControl{
		snapshot: session.ProcessSnapshot{Owners: []session.ProcessOwner{
			{
				SessionID: "root",
				Processes: []session.Process{
					{ID: "shell-1", Kind: "shell", Status: "running"},
					{ID: "monitor-1", Kind: "monitor", Status: "exited"},
				},
			},
			{
				SessionID: "child",
				Processes: []session.Process{{ID: "terminal-1", Kind: "terminal", Status: "running"}},
			},
			{SessionID: "idle-child", Processes: []session.Process{}},
		}},
		results: map[string]session.ProcessTermination{
			"root":  {SessionID: "root", Results: []session.ProcessTerminationResult{{ID: "shell-1", OK: true}}},
			"child": {SessionID: "child", Results: []session.ProcessTerminationResult{{ID: "terminal-1", OK: true}}},
		},
	}

	count, err := reapProcessTree(context.Background(), control)
	if err != nil {
		t.Fatalf("reapProcessTree() error = %v", err)
	}
	if count != 2 {
		t.Fatalf("terminated process count = %d, want 2", count)
	}
	if len(control.calls) != 2 || control.calls[0] != "root/" || control.calls[1] != "child/" {
		t.Fatalf("termination calls = %v, want only running root and child owners", control.calls)
	}
}

func TestReapProcessTreeReportsUnsuccessfulTerminations(t *testing.T) {
	control := &fakeOrphanProcessControl{
		snapshot: session.ProcessSnapshot{Owners: []session.ProcessOwner{{
			SessionID: "root",
			Processes: []session.Process{{ID: "shell-1", Kind: "shell", Status: "running"}},
		}}},
		results: map[string]session.ProcessTermination{
			"root": {SessionID: "root", Results: []session.ProcessTerminationResult{{ID: "shell-1", Error: "kill_failed"}}},
		},
	}
	if _, err := reapProcessTree(context.Background(), control); err == nil {
		t.Fatal("reapProcessTree() accepted a failed process termination")
	}
}

func TestDeleteChatOrphanReaperTerminatesLiveProcessesBeforeClosingSession(t *testing.T) {
	h := newWorkspaceDeleteHarness(t, 1)
	chat := h.chats[0]
	if err := h.store.SetProjectHook(h.ws.ID, "orphan-reaper", true); err != nil {
		t.Fatal(err)
	}
	if err := h.daemon.SetExtensionRequestResult("omo-webchat.processes.list", map[string]any{
		"v": 1,
		"owners": []any{map[string]any{
			"sessionId": chat.ID,
			"processes": []any{map[string]any{
				"id": "bash-orphan", "kind": "shell", "status": "running",
			}},
		}},
	}); err != nil {
		t.Fatal(err)
	}
	if err := h.daemon.SetExtensionRequestResult("omo-webchat.processes.terminate", map[string]any{
		"sessionId": chat.ID,
		"results":   []any{map[string]any{"id": "bash-orphan", "ok": true}},
	}); err != nil {
		t.Fatal(err)
	}

	request := httptest.NewRequest(http.MethodDelete, "/api/workspaces/"+h.ws.ID+"/chats/"+chat.ID, nil)
	request.SetPathValue("wsId", h.ws.ID)
	request.SetPathValue("chatId", chat.ID)
	response := httptest.NewRecorder()
	h.server.handleDeleteChat(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("delete status = %d, body = %s", response.Code, response.Body.String())
	}
	if got := h.daemon.RequestCount(omorpc.CmdExtensionRequest); got != 2 {
		t.Fatalf("process reaper extension requests = %d, want list and terminate before close", got)
	}
	last := h.daemon.LastRequest(omorpc.CmdExtensionRequest)
	if last == nil || last["name"] != "omo-webchat.processes.terminate" {
		t.Fatalf("last process extension request = %+v, want terminate before the session close", last)
	}
	if got := h.daemon.RequestCount(omorpc.CmdCloseSession); got != 1 {
		t.Fatalf("session close requests = %d, want one after process cleanup", got)
	}
}
