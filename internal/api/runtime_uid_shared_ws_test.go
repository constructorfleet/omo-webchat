//go:build runtimeqa && linux

package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/lxzan/gws"
)

type runtimeUIDWebSocket struct {
	conn   *gws.Conn
	frames *primaryFrames
	seen   []map[string]any
}

func openRuntimeUIDWebSocket(t *testing.T, client *http.Client, base, workspaceID, chatID string) (*runtimeUIDWebSocket, map[string]any) {
	t.Helper()
	ws := connectRuntimeUIDWebSocket(t, client, base)
	ws.send(t, map[string]any{"type": "chat.create", "wsId": workspaceID, "chatId": chatID})
	ready := ws.nextEither(t, "ready", "error")
	if ready["type"] != "ready" {
		t.Fatalf("open chat %s: %#v", chatID, ready)
	}
	return ws, ready
}

func connectRuntimeUIDWebSocket(t *testing.T, client *http.Client, base string) *runtimeUIDWebSocket {
	t.Helper()
	parsed, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	cookies := client.Jar.Cookies(parsed)
	parts := make([]string, 0, len(cookies))
	for _, cookie := range cookies {
		parts = append(parts, cookie.Name+"="+cookie.Value)
	}
	frames := &primaryFrames{frames: make(chan json.RawMessage, 256), closed: make(chan struct{})}
	socket, _, err := gws.NewClient(frames, &gws.ClientOption{
		Addr:          "ws" + strings.TrimPrefix(base, "http") + "/api/v2/ws",
		RequestHeader: http.Header{"Cookie": []string{strings.Join(parts, "; ")}},
	})
	if err != nil {
		t.Fatal(err)
	}
	go func() {
		socket.ReadLoop()
		close(frames.closed)
	}()
	ws := &runtimeUIDWebSocket{conn: socket, frames: frames}
	t.Cleanup(func() { ws.close(t) })
	hello := ws.next(t, "hello")
	if hello["type"] != "hello" {
		t.Fatalf("server hello = %#v", hello)
	}
	ws.send(t, map[string]any{"type": "hello", "version": 4})
	return ws
}

func (ws *runtimeUIDWebSocket) send(t *testing.T, frame map[string]any) {
	t.Helper()
	raw, err := json.Marshal(frame)
	if err != nil {
		t.Fatal(err)
	}
	if err := ws.conn.WriteMessage(gws.OpcodeText, raw); err != nil {
		t.Fatal(err)
	}
}

func (ws *runtimeUIDWebSocket) next(t *testing.T, want string) map[string]any {
	t.Helper()
	return ws.nextMatching(t, 120*time.Second, func(frame map[string]any) bool { return frame["type"] == want })
}

func (ws *runtimeUIDWebSocket) nextEither(t *testing.T, first, second string) map[string]any {
	t.Helper()
	return ws.nextMatching(t, 120*time.Second, func(frame map[string]any) bool {
		return frame["type"] == first || frame["type"] == second
	})
}

func (ws *runtimeUIDWebSocket) nextMatching(t *testing.T, timeout time.Duration, matches func(map[string]any) bool) map[string]any {
	t.Helper()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		select {
		case raw := <-ws.frames.frames:
			var frame map[string]any
			if err := json.Unmarshal(raw, &frame); err != nil {
				t.Fatal(err)
			}
			ws.seen = append(ws.seen, frame)
			if matches(frame) {
				return frame
			}
		case <-ws.frames.closed:
			t.Fatal("websocket closed before the expected frame")
		case <-timer.C:
			t.Fatal("websocket frame deadline")
		}
	}
}

func (ws *runtimeUIDWebSocket) close(t *testing.T) {
	t.Helper()
	_ = ws.conn.WriteClose(1000, nil)
	select {
	case <-ws.frames.closed:
	case <-time.After(10 * time.Second):
		t.Error("websocket close deadline")
	}
}
