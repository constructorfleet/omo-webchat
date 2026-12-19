package api

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

func writeAdoptableDiskSession(t *testing.T, agentDir, cwd, id, name string) string {
	t.Helper()
	dir := filepath.Join(agentDir, "sessions", sessionDirNameForCwd(cwd))
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, id+".jsonl")
	body := fmt.Sprintf("{\"type\":\"session\",\"id\":%q,\"version\":3,\"timestamp\":\"2026-09-02T00:00:00Z\",\"cwd\":%q}\n", id, cwd)
	if name != "" {
		body += fmt.Sprintf("{\"type\":\"session_info\",\"id\":\"info\",\"parentId\":null,\"name\":%q}\n", name)
	}
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func appendAdoptableUserMessage(t *testing.T, path, id, text string) {
	t.Helper()
	file, err := os.OpenFile(path, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	message := map[string]any{
		"type": "message", "id": id, "parentId": nil,
		"message": map[string]any{"role": "user", "content": []map[string]string{{"type": "text", "text": text}}},
	}
	encoded, err := json.Marshal(message)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.Write(append(encoded, '\n')); err != nil {
		t.Fatal(err)
	}
}

type adoptionSessionSubscriber struct {
	frames chan session.Frame
}

func (s *adoptionSessionSubscriber) Deliver(frame session.Frame) { s.frames <- frame }
func (s *adoptionSessionSubscriber) Cancel() error               { return nil }
func (s *adoptionSessionSubscriber) await(t *testing.T, kind session.FrameKind) session.Frame {
	t.Helper()
	timer := time.NewTimer(5 * time.Second)
	defer timer.Stop()
	for {
		select {
		case frame := <-s.frames:
			if frame.Kind == kind {
				return frame
			}
		case <-timer.C:
			t.Fatalf("timed out waiting for session frame %s", kind)
		}
	}
}

type adoptionChatRef struct{ chat cursorstore.Chat }

func (r adoptionChatRef) ChatID() string { return r.chat.ID }
func (r adoptionChatRef) CWD() string    { return r.chat.CWD }
