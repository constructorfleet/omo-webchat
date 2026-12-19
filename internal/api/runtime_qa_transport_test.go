//go:build runtimeqa

package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/lxzan/gws"
)

type primaryQA struct {
	t                           *testing.T
	root, base, evidence, agent string
	cfg                         *config.Config
	client                      *http.Client
	cancel                      context.CancelFunc
	done                        chan error
	wire                        []any
	prestarted                  *omorpc.EnsuredDaemon
	startupTimeout              time.Duration
}

func (q *primaryQA) start() {
	q.t.Helper()
	if os.Getenv("WORKSPACE_RUNTIME_QA_PRESTART") == "1" {
		q.prestart()
	}
	ctx, cancel := context.WithCancel(q.t.Context())
	q.cancel = cancel
	q.done = make(chan error, 1)
	ready := make(chan struct{})
	log, err := os.OpenFile(filepath.Join(q.evidence, "primary-server.log"), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		q.t.Fatal(err)
	}
	go func() {
		err := Run(ctx, q.cfg, slog.New(slog.NewTextHandler(log, nil)), func() error { close(ready); return nil })
		q.done <- err
		log.Close()
	}()
	startupTimeout := q.startupTimeout
	if startupTimeout <= 0 {
		startupTimeout = 120 * time.Second
	}
	select {
	case <-ready:
	case err := <-q.done:
		q.cancel = nil
		q.diagnostics()
		raw, logErr := os.ReadFile(filepath.Join(q.cfg.StateDir, "daemon-spawn.log"))
		if logErr == nil {
			qaPut(q.t, filepath.Join(q.evidence, "daemon-spawn.log"), string(raw))
		}
		q.t.Fatalf("server startup: %v; spawn log read: %v; %s", err, logErr, raw)
	case <-time.After(startupTimeout):
		q.t.Fatalf("server readiness deadline after %s", startupTimeout)
	}
	jar, err := cookiejar.New(nil)
	if err != nil {
		q.t.Fatal(err)
	}
	q.client = &http.Client{Jar: jar, Timeout: 120 * time.Second}
	q.request("POST", "/api/login", `{"password":"runtime-qa"}`, http.StatusOK)
}

func (q *primaryQA) stop() {
	q.t.Helper()
	defer func() {
		if q.prestarted != nil {
			if err := q.prestarted.StopBounded(15 * time.Second); err != nil {
				q.t.Errorf("prestarted engine shutdown: %v", err)
			}
			q.prestarted = nil
		}
	}()
	if q.cancel == nil {
		return
	}
	q.cancel()
	q.cancel = nil
	select {
	case err := <-q.done:
		if err != nil {
			q.t.Errorf("server shutdown: %v", err)
		}
	case <-time.After(25 * time.Second):
		q.t.Error("server shutdown deadline")
	}
	if q.client != nil {
		q.client.CloseIdleConnections()
	}
}

func (q *primaryQA) request(method, path, body string, status int) []byte {
	q.t.Helper()
	req, err := http.NewRequestWithContext(q.t.Context(), method, q.base+path, strings.NewReader(body))
	if err != nil {
		q.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	response, err := q.client.Do(req)
	if err != nil {
		q.t.Fatal(err)
	}
	raw, err := io.ReadAll(response.Body)
	closeErr := response.Body.Close()
	if err != nil || closeErr != nil {
		q.t.Fatal(err, closeErr)
	}
	headers := response.Header.Clone()
	headers.Del("Set-Cookie")
	q.wire = append(q.wire, map[string]any{"surface": "http", "method": method, "path": path, "status": response.StatusCode, "headers": headers, "body": json.RawMessage(raw)})
	if response.StatusCode != status {
		q.t.Fatalf("%s %s = %d: %s", method, path, response.StatusCode, raw)
	}
	return raw
}

type primaryFrames struct {
	gws.BuiltinEventHandler
	frames chan json.RawMessage
	closed chan struct{}
}

func (f *primaryFrames) OnMessage(_ *gws.Conn, message *gws.Message) {
	defer message.Close()
	f.frames <- append(json.RawMessage(nil), message.Bytes()...)
}

func (q *primaryQA) open(ws, chat string) (bool, func()) {
	q.t.Helper()
	frames := &primaryFrames{frames: make(chan json.RawMessage, 256), closed: make(chan struct{})}
	parsed, err := url.Parse(q.base)
	if err != nil {
		q.t.Fatal(err)
	}
	cookies := q.client.Jar.Cookies(parsed)
	parts := make([]string, 0, len(cookies))
	for _, cookie := range cookies {
		parts = append(parts, cookie.Name+"="+cookie.Value)
	}
	socket, _, err := gws.NewClient(frames, &gws.ClientOption{Addr: "ws" + strings.TrimPrefix(q.base, "http") + "/api/v2/ws", RequestHeader: http.Header{"Cookie": []string{strings.Join(parts, "; ")}}})
	if err != nil {
		q.t.Fatal(err)
	}
	go func() { socket.ReadLoop(); close(frames.closed) }()
	closeSocket := func() {
		if err := socket.WriteClose(1000, nil); err != nil {
			q.t.Error(err)
		}
		select {
		case <-frames.closed:
		case <-time.After(10 * time.Second):
			q.t.Error("websocket close deadline")
		}
	}
	select {
	case hello := <-frames.frames:
		q.wire = append(q.wire, map[string]any{"surface": "ws", "direction": "received", "frame": hello})
		var frame struct {
			Type string `json:"type"`
		}
		if err := json.Unmarshal(hello, &frame); err != nil || frame.Type != "hello" {
			closeSocket()
			q.t.Fatalf("server hello: %s %v", hello, err)
		}
	case <-time.After(10 * time.Second):
		closeSocket()
		q.t.Fatal("server hello deadline")
	}
	if err := socket.WriteMessage(gws.OpcodeText, []byte(`{"type":"hello","version":4}`)); err != nil {
		closeSocket()
		q.t.Fatal(err)
	}
	q.wire = append(q.wire, map[string]any{"surface": "ws", "direction": "sent", "frame": json.RawMessage(`{"type":"hello","version":4}`)})
	message := map[string]any{"type": "chat.create", "wsId": ws, "chatId": chat}
	raw, err := json.Marshal(message)
	if err != nil {
		q.t.Fatal(err)
	}
	q.wire = append(q.wire, map[string]any{"surface": "ws", "direction": "sent", "frame": message})
	if err := socket.WriteMessage(gws.OpcodeText, raw); err != nil {
		q.t.Fatal(err)
	}
	timer := time.NewTimer(120 * time.Second)
	defer timer.Stop()
	for {
		select {
		case raw := <-frames.frames:
			q.wire = append(q.wire, map[string]any{"surface": "ws", "direction": "received", "frame": raw})
			var frame struct {
				Type    string `json:"type"`
				Resumed bool   `json:"resumed"`
				Code    string `json:"code"`
			}
			if err := json.Unmarshal(raw, &frame); err != nil {
				q.t.Fatal(err)
			}
			switch frame.Type {
			case "ready":
				return frame.Resumed, closeSocket
			case "error":
				closeSocket()
				q.t.Fatalf("native open failed: %s", raw)
			}
		case <-timer.C:
			closeSocket()
			q.t.Fatal("native open deadline")
		}
	}
}
