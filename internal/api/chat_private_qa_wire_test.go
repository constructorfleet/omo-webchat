package api

import (
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/lxzan/gws"
)

type privateQAWire struct {
	t        *testing.T
	fixture  wsAuthzFixture
	evidence string
	mu       sync.Mutex
	http     []privateQAResponse
	ws       []privateQAFrame
}

type privateQAResponse struct {
	Actor   string      `json:"actor"`
	Method  string      `json:"method"`
	Path    string      `json:"path"`
	Status  int         `json:"status"`
	Headers http.Header `json:"headers"`
	Body    string      `json:"body"`
}

type privateQAFrame struct {
	Actor     string          `json:"actor"`
	Direction string          `json:"direction"`
	Frame     json.RawMessage `json:"frame"`
}

type privateQACollector struct {
	activityE2ECollector
	wire  *privateQAWire
	actor string
}

func (c *privateQACollector) OnMessage(sock *gws.Conn, message *gws.Message) {
	c.wire.recordFrame(c.actor, "receive", append(json.RawMessage(nil), message.Bytes()...))
	c.activityE2ECollector.OnMessage(sock, message)
}

func (q *privateQAWire) recordFrame(actor, direction string, frame json.RawMessage) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.ws = append(q.ws, privateQAFrame{Actor: actor, Direction: direction, Frame: frame})
}

func (q *privateQAWire) get(actor, path string) privateQAResponse {
	q.t.Helper()
	base := "http" + strings.TrimPrefix(q.fixture.url, "ws")
	base = strings.TrimSuffix(base, "/api/v2/ws")
	request, err := http.NewRequestWithContext(q.t.Context(), http.MethodGet, base+path, nil)
	if err != nil {
		q.t.Fatal(err)
	}
	request.AddCookie(&http.Cookie{Name: auth.CookieName, Value: q.fixture.tokens[actor]})
	client := &http.Client{Timeout: 10 * time.Second}
	response, err := client.Do(request)
	if err != nil {
		q.t.Fatal(err)
	}
	defer response.Body.Close()
	body, err := io.ReadAll(response.Body)
	if err != nil {
		q.t.Fatal(err)
	}
	record := privateQAResponse{Actor: actor, Method: request.Method, Path: path, Status: response.StatusCode, Headers: response.Header, Body: string(body)}
	q.http = append(q.http, record)
	return record
}

type privateQASocket struct {
	wire   *privateQAWire
	actor  string
	conn   *gws.Conn
	frames *privateQACollector
}

func (q *privateQAWire) connect(actor string) privateQASocket {
	q.t.Helper()
	frames := &privateQACollector{wire: q, actor: actor, activityE2ECollector: activityE2ECollector{notify: make(chan struct{}, 64), closed: make(chan struct{})}}
	conn, response, err := gws.NewClient(frames, &gws.ClientOption{Addr: q.fixture.url, RequestHeader: http.Header{"Cookie": {auth.CookieName + "=" + q.fixture.tokens[actor]}}})
	if err != nil {
		q.t.Fatal(err)
	}
	q.http = append(q.http, privateQAResponse{Actor: actor, Method: "GET", Path: "/api/v2/ws", Status: response.StatusCode, Headers: response.Header})
	go conn.ReadLoop()
	q.t.Cleanup(func() {
		// testing cancels t.Context before Cleanup; server shutdown can have
		// already closed this socket. Only that exact close result is benign.
		if err := conn.WriteClose(1000, nil); err != nil && !errors.Is(err, net.ErrClosed) {
			q.t.Error(err)
		}
		select {
		case <-frames.closed:
		case <-time.After(5 * time.Second):
			q.t.Error("QA websocket did not close")
		}
	})
	frames.next(q.t, "hello")
	socket := privateQASocket{wire: q, actor: actor, conn: conn, frames: frames}
	socket.send(map[string]any{"type": "hello", "version": 4})
	return socket
}

func (s privateQASocket) send(frame any) {
	s.wire.t.Helper()
	raw, err := json.Marshal(frame)
	if err != nil {
		s.wire.t.Fatal(err)
	}
	s.wire.recordFrame(s.actor, "send", raw)
	if err := s.conn.WriteMessage(gws.OpcodeText, raw); err != nil {
		s.wire.t.Fatal(err)
	}
}

func (q *privateQAWire) save() {
	q.t.Helper()
	q.mu.Lock()
	defer q.mu.Unlock()
	for name, data := range map[string]any{"http": q.http, "websocket": q.ws} {
		raw, err := json.MarshalIndent(data, "", "  ")
		if err != nil {
			q.t.Error(err)
			continue
		}
		if err := os.WriteFile(filepath.Join(q.evidence, "private-chat-"+name+".json"), raw, 0o600); err != nil {
			q.t.Error(err)
		}
	}
}
