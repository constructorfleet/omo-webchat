package session

import (
	"errors"
	"strings"
	"testing"
)

func TestDecodeProcessSnapshotKeepsOnlyWellFormedEntries(t *testing.T) {
	raw := `{"v":1,"at":42,"owners":[
		{"sessionId":"root","depth":0,"processes":[
			{"id":"bash_1","kind":"shell","status":"running","command":"npm run dev","startedAtMs":1},
			{"id":"bash_2","kind":"daemon","status":"running"},
			{"id":"bash_3","kind":"monitor","status":"sleeping"},
			{"id":"","kind":"shell","status":"running"},
			{"id":"bash_4","kind":"terminal","status":"terminated","exitCode":143}
		]},
		{"sessionId":"","depth":1,"processes":[]},
		{"sessionId":"child\u0000","depth":1,"processes":[]},
		{"sessionId":"child","parentSessionId":"root","taskId":"task-1","depth":99,"processes":[
			{"id":"bash_9","kind":"monitor","status":"exited","command":"` + strings.Repeat("x", maxProcessTextBytes+10) + `"}
		]}
	]}`
	snapshot, err := decodeProcessSnapshot([]byte(raw))
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.At != 42 || len(snapshot.Owners) != 2 {
		t.Fatalf("owners = %+v", snapshot.Owners)
	}
	root, child := snapshot.Owners[0], snapshot.Owners[1]
	if got := len(root.Processes); got != 2 || root.Processes[0].ID != "bash_1" || root.Processes[1].ID != "bash_4" {
		t.Fatalf("root processes = %+v", root.Processes)
	}
	if root.Processes[1].ExitCode == nil || *root.Processes[1].ExitCode != 143 {
		t.Fatalf("exit code = %v", root.Processes[1].ExitCode)
	}
	if child.SessionID != "child" || child.ParentSessionID != "root" || child.TaskID != "task-1" || child.Depth != maxProcessDepth {
		t.Fatalf("child owner = %+v", child)
	}
	if got := len(child.Processes[0].Command); got != maxProcessTextBytes {
		t.Fatalf("command length = %d, want %d", got, maxProcessTextBytes)
	}
}

func TestDecodeProcessSnapshotRejectsForeignVersion(t *testing.T) {
	if _, err := decodeProcessSnapshot([]byte(`{"v":2,"owners":[]}`)); !errors.Is(err, ErrProcessControlUnavailable) {
		t.Fatalf("version 2 = %v, want ErrProcessControlUnavailable", err)
	}
	if _, ok := normalizeProcessEvent([]byte(`{"v":1,"owners":"nope"}`)); ok {
		t.Fatal("malformed pushed snapshot was forwarded")
	}
}
