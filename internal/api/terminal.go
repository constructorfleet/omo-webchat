package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"sync"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
	"github.com/lxzan/gws"
)

// TerminalOpener starts a shell and returns its pseudo-terminal master. In
// multi-user mode it is the accounts manager (the supervisor starts the
// shell as the user, or as root for the admin-console context); otherwise it
// starts the shell as the server account.
type TerminalOpener interface {
	OpenTerminal(context.Context, accounts.TerminalRequest) (*os.File, error)
}

const (
	defaultTerminalCols  = 80
	defaultTerminalRows  = 24
	terminalReadBuffer   = 32 << 10
	terminalMaxFrame     = 64 << 10
	terminalSessionKey   = "terminal"
	terminalClosedReason = "shell exited"
	maxTerminalSize      = privproto.MaxTerminalSize
)

// The terminal routes upgrade to a WebSocket: binary frames carry raw
// terminal bytes both ways, and a text frame {"type":"resize","cols","rows"}
// resizes the terminal. The launch context picks the account: Settings >
// General and a project shell (editor role) run as the authenticated user's
// own OS account, the admin console runs as root. The break-glass local
// admin has no OS account, so in multi-user mode it gets no Settings or
// project shell at all; its only shell is the admin console's root one.
// Outside multi-user mode every shell runs as the server account, so only
// admins get one.
func (s *Server) terminalRoutes() []route {
	return []route{
		{method: http.MethodGet, pattern: "/api/me/terminal", policy: authenticatedPolicy, handler: s.handleHomeTerminal},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/terminal", policy: projectPolicy(identity.RoleEditor), handler: s.handleProjectTerminal},
		{method: http.MethodGet, pattern: "/api/admin/terminal", policy: adminPolicy, handler: s.handleAdminTerminal},
	}
}

// terminalScope is where a terminal was opened. The launch context, not the
// caller's identity, decides which account the shell runs as.
type terminalScope int

const (
	// terminalScopeUser is Settings > General and a project's file browser:
	// the shell runs as the authenticated user's own OS account.
	terminalScopeUser terminalScope = iota
	// terminalScopeAdmin is the admin console: the shell runs as root.
	terminalScopeAdmin
)

func (s *Server) handleHomeTerminal(w http.ResponseWriter, r *http.Request) {
	s.serveTerminal(w, r, terminalScopeUser, "", func(auth.Principal) bool { return true })
}

func (s *Server) handleProjectTerminal(w http.ResponseWriter, r *http.Request) {
	workspace := projectFrom(r.Context()).workspace
	s.serveTerminal(w, r, terminalScopeUser, workspace.Path, func(principal auth.Principal) bool {
		return s.projectRole(principal, workspace.ID) >= identity.RoleEditor
	})
}

// handleAdminTerminal is the admin console's root context; adminPolicy has
// already refused non-admins before the handler runs.
func (s *Server) handleAdminTerminal(w http.ResponseWriter, r *http.Request) {
	s.serveTerminal(w, r, terminalScopeAdmin, "", func(auth.Principal) bool { return true })
}

func (s *Server) serveTerminal(w http.ResponseWriter, r *http.Request, scope terminalScope, dir string, allowed func(auth.Principal) bool) {
	principal := principalFromRequest(r)
	multiUser := s.cfg != nil && s.cfg.MultiUser
	// Root is a property of the launch context: only the admin console opens
	// a root shell. The break-glass local admin has no OS account, so the
	// user-facing surfaces have no account to run as and refuse it a shell.
	root := multiUser && principal.Admin && scope == terminalScopeAdmin
	permitted := func(current auth.Principal) bool {
		if root || !multiUser {
			return current.Admin
		}
		if current.UserID == "local" {
			return false
		}
		return allowed(current)
	}
	if s.terminals == nil || !permitted(principal) {
		writeError(w, http.StatusNotFound, "terminal unavailable")
		return
	}
	if !wsbridge.OriginAllowed(r, s.publicHost()) {
		writeError(w, http.StatusForbidden, "websocket origin not allowed")
		return
	}
	cols, rows, ok := terminalSize(r.URL.Query())
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid terminal size")
		return
	}
	master, err := s.terminals.opener.OpenTerminal(r.Context(), accounts.TerminalRequest{
		UserID: principal.UserID, Root: root, Dir: dir, Cols: cols, Rows: rows,
	})
	if err != nil {
		s.writeTerminalError(w, err)
		return
	}
	master, err = pollableTerminal(master)
	if err != nil {
		s.logger.Error("terminal descriptor", "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
		return
	}
	session := &terminalSession{token: principal.Token, master: master, allowed: func() bool {
		current, ok := s.resolvePrincipal(principal.UserID)
		return ok && permitted(current)
	}}
	s.terminals.serve(w, r, session)
}

func (s *Server) publicHost() string {
	if s.cfg == nil {
		return ""
	}
	public, err := url.Parse(s.cfg.PublicURL)
	if err != nil {
		return ""
	}
	return public.Host
}

func terminalSize(query url.Values) (cols, rows uint16, ok bool) {
	parse := func(key string, fallback uint16) (uint16, bool) {
		raw := query.Get(key)
		if raw == "" {
			return fallback, true
		}
		value, err := strconv.ParseUint(raw, 10, 16)
		return uint16(value), err == nil && value >= 1 && value <= maxTerminalSize
	}
	cols, colsOK := parse("cols", defaultTerminalCols)
	rows, rowsOK := parse("rows", defaultTerminalRows)
	return cols, rows, colsOK && rowsOK
}

func (s *Server) writeTerminalError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, accounts.ErrLocalUser):
		writeError(w, http.StatusNotFound, "this account has no home")
	case errors.Is(err, accounts.ErrProvisioning):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "account_not_ready", "code": "account_not_ready"})
	case errors.Is(err, accounts.ErrTerminalRefused):
		writeError(w, http.StatusForbidden, "terminal refused")
	case errors.Is(err, errors.ErrUnsupported):
		writeError(w, http.StatusNotFound, "terminal unavailable")
	default:
		s.logger.Error("open terminal failed", "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
	}
}

// terminalHub owns every open terminal socket so a revoked session token or
// an identity change that removes access closes the shell.
type terminalHub struct {
	opener   TerminalOpener
	upgrader *gws.Upgrader
	mu       sync.Mutex
	open     map[*terminalSession]struct{}
}

type terminalSession struct {
	token     string
	master    *os.File
	allowed   func() bool
	socket    *gws.Conn
	closeOnce sync.Once
}

type terminalControl struct {
	Type string `json:"type"`
	Cols uint16 `json:"cols"`
	Rows uint16 `json:"rows"`
}

func newTerminalHub(opener TerminalOpener) *terminalHub {
	hub := &terminalHub{opener: opener, open: make(map[*terminalSession]struct{})}
	hub.upgrader = gws.NewUpgrader(hub, &gws.ServerOption{
		Recovery:           gws.Recovery,
		ReadMaxPayloadSize: terminalMaxFrame,
		PermessageDeflate:  gws.PermessageDeflate{Enabled: true},
	})
	return hub
}

func (h *terminalHub) serve(w http.ResponseWriter, r *http.Request, session *terminalSession) {
	socket, err := h.upgrader.Upgrade(w, r)
	if err != nil {
		_ = session.master.Close()
		return
	}
	session.socket = socket
	socket.Session().Store(terminalSessionKey, session)
	h.mu.Lock()
	h.open[session] = struct{}{}
	h.mu.Unlock()
	go socket.ReadLoop()
}

func sessionOf(socket *gws.Conn) *terminalSession {
	value, _ := socket.Session().Load(terminalSessionKey)
	session, _ := value.(*terminalSession)
	return session
}

// OnOpen pumps shell output to the socket until the shell exits, then closes
// the socket normally.
func (h *terminalHub) OnOpen(socket *gws.Conn) {
	session := sessionOf(socket)
	go func() {
		buf := make([]byte, terminalReadBuffer)
		for {
			n, err := session.master.Read(buf)
			if n > 0 {
				if writeErr := socket.WriteMessage(gws.OpcodeBinary, buf[:n]); writeErr != nil {
					return
				}
			}
			if err != nil {
				_ = socket.WriteClose(1000, []byte(terminalClosedReason))
				return
			}
		}
	}()
}

func (h *terminalHub) OnMessage(socket *gws.Conn, message *gws.Message) {
	defer message.Close()
	session := sessionOf(socket)
	if message.Opcode == gws.OpcodeBinary {
		if _, err := session.master.Write(message.Bytes()); err != nil {
			_ = socket.WriteClose(1000, []byte(terminalClosedReason))
		}
		return
	}
	var control terminalControl
	if err := json.Unmarshal(message.Bytes(), &control); err != nil || control.Type != "resize" ||
		control.Cols < 1 || control.Cols > maxTerminalSize || control.Rows < 1 || control.Rows > maxTerminalSize {
		_ = socket.WriteClose(1003, []byte("invalid control frame"))
		return
	}
	_ = resizeTerminal(session.master, control.Cols, control.Rows)
}

func (h *terminalHub) OnClose(socket *gws.Conn, _ error) {
	h.release(sessionOf(socket))
}

func (h *terminalHub) OnPing(socket *gws.Conn, payload []byte) {
	_ = socket.WritePong(payload)
}

func (h *terminalHub) OnPong(*gws.Conn, []byte) {}

func (h *terminalHub) release(session *terminalSession) {
	session.closeOnce.Do(func() {
		h.mu.Lock()
		delete(h.open, session)
		h.mu.Unlock()
		_ = session.master.Close()
	})
}

func (h *terminalHub) sessions() []*terminalSession {
	h.mu.Lock()
	defer h.mu.Unlock()
	sessions := make([]*terminalSession, 0, len(h.open))
	for session := range h.open {
		sessions = append(sessions, session)
	}
	return sessions
}

func (h *terminalHub) closeWhere(match func(*terminalSession) bool, code uint16, reason string) {
	for _, session := range h.sessions() {
		if match(session) {
			_ = session.socket.WriteClose(code, []byte(reason))
			h.release(session)
		}
	}
}

func (h *terminalHub) closeTokens(tokens []string) {
	revoked := make(map[string]bool, len(tokens))
	for _, token := range tokens {
		revoked[token] = true
	}
	h.closeWhere(func(session *terminalSession) bool { return revoked[session.token] }, 4401, "session revoked")
}

func (h *terminalHub) recheck(identity.Change) {
	h.closeWhere(func(session *terminalSession) bool { return !session.allowed() }, 4403, "access revoked")
}

func (h *terminalHub) closeAll() {
	h.closeWhere(func(*terminalSession) bool { return true }, 1001, "server shutting down")
}
