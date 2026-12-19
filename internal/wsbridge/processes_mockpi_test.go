//go:build !windows

package wsbridge

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

func TestChatProcessesListPeekAndTerminateRealProcess(t *testing.T) {
	var pidFile string
	h := newMockPiHarness(t, "processes", func(dir string) []string {
		pidFile = filepath.Join(dir, "shell.pid")
		return []string{"MOCK_PI_RESUME_IDENTITY=" + filepath.Join(dir, "engine.jsonl"), "MOCK_PI_SPAWN_PROCESS=exec sleep 600", "MOCK_PI_SPAWN_PID_FILE=" + pidFile}
	})
	conn, frames := h.connect(t)
	writeClient(t, conn, map[string]any{"type": "chat.create", "wsId": "ws-1", "chatId": "processes"})
	frames.next(t, "ready")
	writeClient(t, conn, map[string]any{"type": "chat.send", "sessionId": "processes", "requestId": "spawn", "run": map[string]any{"kind": "prompt", "message": "start a shell"}})
	frames.nextMatching(t, "extensionEvent", 5*time.Second, func(f map[string]any) bool {
		return f["name"] == session.ProcessEventName && processStatusIn(f, "running")
	})

	live, ok := h.manager.Get("processes")
	if !ok {
		t.Fatal("chat has no live session")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	snapshot, err := live.Processes(ctx)
	if err != nil {
		t.Fatalf("Processes: %v", err)
	}
	if len(snapshot.Owners) != 1 || len(snapshot.Owners[0].Processes) != 1 {
		t.Fatalf("snapshot = %+v", snapshot)
	}
	owner, process := snapshot.Owners[0], snapshot.Owners[0].Processes[0]
	if process.Kind != "shell" || process.Status != "running" || !strings.Contains(process.Command, "exec sleep 600") {
		t.Fatalf("process = %+v", process)
	}
	raw, err := os.ReadFile(pidFile)
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = syscall.Kill(pid, syscall.SIGKILL) })
	if err := syscall.Kill(pid, 0); err != nil {
		t.Fatalf("background shell %d not running before terminate: %v", pid, err)
	}

	output, err := live.PeekProcess(ctx, owner.SessionID, process.ID)
	if err != nil || !output.Running || output.ID != process.ID {
		t.Fatalf("PeekProcess = %+v, %v", output, err)
	}
	if _, err := live.TerminateProcesses(ctx, "another-chat-session", process.ID); !errors.Is(err, session.ErrProcessNotFound) {
		t.Fatalf("terminate outside the chat's tree = %v, want ErrProcessNotFound", err)
	}

	result, err := live.TerminateProcesses(ctx, owner.SessionID, process.ID)
	if err != nil || len(result.Results) != 1 || !result.Results[0].OK {
		t.Fatalf("TerminateProcesses = %+v, %v", result, err)
	}
	if err := syscall.Kill(pid, 0); !errors.Is(err, syscall.ESRCH) {
		t.Fatalf("background shell %d still exists after terminate: %v", pid, err)
	}
	frames.nextMatching(t, "extensionEvent", 5*time.Second, func(f map[string]any) bool {
		return f["name"] == session.ProcessEventName && processStatusIn(f, "terminated")
	})
	if _, err := live.TerminateProcesses(ctx, owner.SessionID, process.ID); !errors.Is(err, session.ErrProcessNotFound) {
		t.Fatalf("second terminate = %v, want ErrProcessNotFound", err)
	}
}

func TestChatProcessesReportEngineWithoutExtension(t *testing.T) {
	h := newMockPiHarness(t, "processes", func(dir string) []string {
		return []string{"MOCK_PI_RESUME_IDENTITY=" + filepath.Join(dir, "engine.jsonl"), "MOCK_PI_NO_PROCESS_EXTENSION=1"}
	})
	conn, frames := h.connect(t)
	writeClient(t, conn, map[string]any{"type": "chat.create", "wsId": "ws-1", "chatId": "processes"})
	frames.next(t, "ready")
	fence(t, conn, frames, "processes-ready")
	live, ok := h.manager.Get("processes")
	if !ok {
		t.Fatal("chat has no live session")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := live.Processes(ctx); !errors.Is(err, session.ErrProcessControlUnavailable) {
		t.Fatalf("Processes = %v, want ErrProcessControlUnavailable", err)
	}
}

func processStatusIn(frame map[string]any, status string) bool {
	data, _ := frame["data"].(map[string]any)
	owners, _ := data["owners"].([]any)
	for _, rawOwner := range owners {
		owner, _ := rawOwner.(map[string]any)
		processes, _ := owner["processes"].([]any)
		for _, rawProcess := range processes {
			if process, _ := rawProcess.(map[string]any); process["status"] == status {
				return true
			}
		}
	}
	return false
}
