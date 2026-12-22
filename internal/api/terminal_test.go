//go:build !windows

package api

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/creack/pty"
	"github.com/lxzan/gws"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

// ptyOpener stands in for the supervisor: it hands out a real
// pseudo-terminal master and keeps the tty end for the test to play the
// shell.
type ptyOpener struct {
	mu       sync.Mutex
	requests []accounts.TerminalRequest
	ttys     chan *os.File
}

func newPTYOpener() *ptyOpener { return &ptyOpener{ttys: make(chan *os.File, 4)} }

func (o *ptyOpener) OpenTerminal(_ context.Context, req accounts.TerminalRequest) (*os.File, error) {
	o.mu.Lock()
	o.requests = append(o.requests, req)
	o.mu.Unlock()
	master, tty, err := pty.Open()
	if err != nil {
		return nil, err
	}
	o.ttys <- tty
	return master, nil
}

func (o *ptyOpener) lastRequest(t *testing.T) accounts.TerminalRequest {
	t.Helper()
	o.mu.Lock()
	defer o.mu.Unlock()
	if len(o.requests) == 0 {
		t.Fatal("no terminal was opened")
	}
	return o.requests[len(o.requests)-1]
}

type terminalClient struct {
	gws.BuiltinEventHandler
	output chan []byte
	closed chan error
}

func (c *terminalClient) OnMessage(_ *gws.Conn, message *gws.Message) {
	c.output <- bytes.Clone(message.Bytes())
	message.Close()
}

func (c *terminalClient) OnClose(_ *gws.Conn, err error) { c.closed <- err }

func (c *terminalClient) awaitOutput(t *testing.T, want string) {
	t.Helper()
	var seen []byte
	deadline := time.After(5 * time.Second)
	for !bytes.Contains(seen, []byte(want)) {
		select {
		case chunk := <-c.output:
			seen = append(seen, chunk...)
		case <-deadline:
			t.Fatalf("terminal output %q never contained %q", seen, want)
		}
	}
}

func (c *terminalClient) awaitClose(t *testing.T, code uint16) {
	t.Helper()
	select {
	case err := <-c.closed:
		var closeErr *gws.CloseError
		if !errors.As(err, &closeErr) || closeErr.Code != code {
			t.Fatalf("close = %v, want code %d", err, code)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the terminal socket stayed open")
	}
}

func dialTerminal(t *testing.T, server *httptest.Server, path, token string) (*gws.Conn, *terminalClient) {
	t.Helper()
	client := &terminalClient{output: make(chan []byte, 64), closed: make(chan error, 1)}
	header := http.Header{}
	header.Set("Cookie", (&http.Cookie{Name: auth.CookieName, Value: token}).String())
	conn, _, err := gws.NewClient(client, &gws.ClientOption{
		Addr:          "ws" + strings.TrimPrefix(server.URL, "http") + path,
		RequestHeader: header,
	})
	if err != nil {
		t.Fatalf("dial %s: %v", path, err)
	}
	go conn.ReadLoop()
	t.Cleanup(func() { _ = conn.NetConn().Close() })
	return conn, client
}

func awaitTTY(t *testing.T, opener *ptyOpener) *os.File {
	t.Helper()
	select {
	case tty := <-opener.ttys:
		t.Cleanup(func() { _ = tty.Close() })
		return tty
	case <-time.After(5 * time.Second):
		t.Fatal("no terminal was opened")
		return nil
	}
}

// readTTYLine reads what the shell side receives up to a newline; the tty is
// in canonical mode, so input arrives a line at a time.
func readTTYLine(t *testing.T, tty *os.File) string {
	t.Helper()
	if err := tty.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 256)
	n, err := tty.Read(buf)
	if err != nil {
		t.Fatalf("read tty: %v", err)
	}
	return string(buf[:n])
}

func awaitHangup(t *testing.T, tty *os.File) {
	t.Helper()
	if err := tty.SetReadDeadline(time.Now().Add(5 * time.Second)); err != nil {
		t.Fatal(err)
	}
	buf := make([]byte, 256)
	for {
		_, err := tty.Read(buf)
		if errors.Is(err, os.ErrDeadlineExceeded) {
			t.Fatal("closing the socket did not hang up the terminal")
		}
		if err != nil {
			return
		}
	}
}

func TestTerminalBridgesBytesResizeAndHangup(t *testing.T) {
	f := newAuthzFixture(t)
	opener := newPTYOpener()
	f.server.terminals = newTerminalHub(opener)
	server := httptest.NewServer(f.server.Handler())
	defer server.Close()

	conn, client := dialTerminal(t, server, "/api/me/terminal?cols=100&rows=30", f.tokens["admin"])
	tty := awaitTTY(t, opener)
	if got := opener.lastRequest(t); got != (accounts.TerminalRequest{UserID: "admin", Cols: 100, Rows: 30}) {
		t.Fatalf("request = %+v", got)
	}

	if _, err := tty.Write([]byte("from-shell\r\n")); err != nil {
		t.Fatal(err)
	}
	client.awaitOutput(t, "from-shell")

	if err := conn.WriteMessage(gws.OpcodeBinary, []byte("typed\n")); err != nil {
		t.Fatal(err)
	}
	if got := readTTYLine(t, tty); got != "typed\n" {
		t.Fatalf("tty read %q", got)
	}

	// Frames are handled in order, so once the following line reaches the
	// tty the resize before it has been applied.
	if err := conn.WriteMessage(gws.OpcodeText, []byte(`{"type":"resize","cols":120,"rows":40}`)); err != nil {
		t.Fatal(err)
	}
	if err := conn.WriteMessage(gws.OpcodeBinary, []byte("after\n")); err != nil {
		t.Fatal(err)
	}
	if got := readTTYLine(t, tty); got != "after\n" {
		t.Fatalf("tty read %q", got)
	}
	if rows, cols, err := pty.Getsize(tty); err != nil || rows != 40 || cols != 120 {
		t.Fatalf("resized size = %dx%d, %v", cols, rows, err)
	}

	if err := conn.WriteClose(1000, nil); err != nil {
		t.Fatal(err)
	}
	awaitHangup(t, tty)
}

func TestTerminalClosesWhenAccessIsRevoked(t *testing.T) {
	f := newAuthzFixture(t)
	opener := newPTYOpener()
	f.server.terminals = newTerminalHub(opener)
	defer f.identities.Subscribe(f.server.terminals.recheck)()
	server := httptest.NewServer(f.server.Handler())
	defer server.Close()

	_, client := dialTerminal(t, server, "/api/me/terminal", f.tokens["admin"])
	tty := awaitTTY(t, opener)
	if err := f.identities.PutUser(identity.User{ID: "admin"}); err != nil {
		t.Fatal(err)
	}
	client.awaitClose(t, 4403)
	awaitHangup(t, tty)
}

func TestTerminalClosesRevokedSessions(t *testing.T) {
	f := newAuthzFixture(t)
	opener := newPTYOpener()
	f.server.terminals = newTerminalHub(opener)
	f.server.sessions.OnRevoke(func(tokens []string, _ string) { f.server.terminals.closeTokens(tokens) })
	server := httptest.NewServer(f.server.Handler())
	defer server.Close()

	_, client := dialTerminal(t, server, "/api/me/terminal", f.tokens["admin"])
	tty := awaitTTY(t, opener)
	logout := httptest.NewRequest(http.MethodPost, "/api/logout", nil)
	if rec := serveAs(f.server.Handler(), f.tokens["admin"], logout); rec.Code != http.StatusOK {
		t.Fatalf("logout status = %d", rec.Code)
	}
	client.awaitClose(t, 4401)
	awaitHangup(t, tty)
}

// putLocalAdmin registers the password-mode break-glass admin, which has
// no OS account, and mints its session token.
func putLocalAdmin(t *testing.T, f authzFixture) {
	t.Helper()
	if err := f.identities.PutUser(identity.User{ID: "local", Admin: true}); err != nil {
		t.Fatal(err)
	}
	token, err := f.server.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}
	f.tokens["local"] = token
}

// The opener runs before the upgrade, so a plain GET shows which shell a
// caller would get without holding a socket open.
func TestTerminalRequestsFollowModeAndRole(t *testing.T) {
	for _, tc := range []struct {
		name      string
		multiUser bool
		user      string
		path      string
		origin    string
		status    int
		setup     func(*testing.T, authzFixture)
		want      *accounts.TerminalRequest
	}{
		// Settings > General and the project file browser always run as the
		// authenticated user's own account, even for admins.
		{name: "multi-user admin settings shell runs as the owner", multiUser: true, user: "admin", path: "/api/me/terminal",
			want: &accounts.TerminalRequest{UserID: "admin", Cols: defaultTerminalCols, Rows: defaultTerminalRows}},
		{name: "multi-user admin project shell runs as the owner", multiUser: true, user: "admin", path: "/api/workspaces/ws-matrix/terminal",
			want: &accounts.TerminalRequest{UserID: "admin", Dir: "<project>", Cols: defaultTerminalCols, Rows: defaultTerminalRows}},
		{name: "multi-user member gets their own shell", multiUser: true, user: "outsider", path: "/api/me/terminal",
			want: &accounts.TerminalRequest{UserID: "outsider", Cols: defaultTerminalCols, Rows: defaultTerminalRows}},
		{name: "project editor starts in the project", multiUser: true, user: "editor", path: "/api/workspaces/ws-matrix/terminal",
			want: &accounts.TerminalRequest{UserID: "editor", Dir: "<project>", Cols: defaultTerminalCols, Rows: defaultTerminalRows}},
		// The admin console is the root context: admins get a root shell,
		// everyone else is refused by the policy.
		{name: "multi-user admin console shell runs as root", multiUser: true, user: "admin", path: "/api/admin/terminal",
			want: &accounts.TerminalRequest{UserID: "admin", Root: true, Cols: defaultTerminalCols, Rows: defaultTerminalRows}},
		{name: "member is refused the admin console shell", multiUser: true, user: "outsider", path: "/api/admin/terminal", status: http.StatusForbidden},
		{name: "admin console outside multi-user runs as the server account", user: "admin", path: "/api/admin/terminal",
			want: &accounts.TerminalRequest{UserID: "admin", Cols: defaultTerminalCols, Rows: defaultTerminalRows}},
		// The break-glass local admin has no OS account, so the user-facing
		// surfaces refuse it a shell; root belongs to the admin console only.
		{name: "break-glass local admin gets no settings shell", multiUser: true, user: "local", path: "/api/me/terminal",
			setup:  putLocalAdmin,
			status: http.StatusNotFound},
		{name: "break-glass local admin gets no project shell", multiUser: true, user: "local", path: "/api/workspaces/ws-matrix/terminal",
			setup:  putLocalAdmin,
			status: http.StatusNotFound},
		{name: "break-glass local admin console shell runs as root", multiUser: true, user: "local", path: "/api/admin/terminal",
			setup: putLocalAdmin,
			want:  &accounts.TerminalRequest{UserID: "local", Root: true, Cols: defaultTerminalCols, Rows: defaultTerminalRows}},
		{name: "project follower is refused", multiUser: true, user: "follower", path: "/api/workspaces/ws-matrix/terminal", status: http.StatusForbidden},
		{name: "member outside multi-user gets none", user: "outsider", path: "/api/me/terminal", status: http.StatusNotFound},
		{name: "cross-site origin is refused", multiUser: true, user: "admin", path: "/api/me/terminal", origin: "https://evil.test", status: http.StatusForbidden},
		{name: "oversized terminal is refused", multiUser: true, user: "admin", path: "/api/me/terminal?cols=5000", status: http.StatusBadRequest},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newAuthzFixture(t)
			if tc.setup != nil {
				tc.setup(t, f)
			}
			f.server.cfg = &config.Config{Root: f.server.cfg.Root, MultiUser: tc.multiUser}
			opener := newPTYOpener()
			f.server.terminals = newTerminalHub(opener)
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			rec := serveAs(f.server.Handler(), f.tokens[tc.user], req)
			if tc.want == nil {
				if rec.Code != tc.status {
					t.Fatalf("status = %d, want %d", rec.Code, tc.status)
				}
				if len(opener.requests) != 0 {
					t.Fatalf("opened %+v", opener.requests)
				}
				return
			}
			want := *tc.want
			if want.Dir == "<project>" {
				workspace, err := f.cursors.GetWorkspace("ws-matrix")
				if err != nil {
					t.Fatal(err)
				}
				want.Dir = workspace.Path
			}
			if got := opener.lastRequest(t); got != want {
				t.Fatalf("request = %+v, want %+v", got, want)
			}
		})
	}
}
