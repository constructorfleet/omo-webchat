package api

import (
	"encoding/json"
	"errors"
	"io/fs"
	"net"
	"net/http"
	"path"
	"slices"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/frontend"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

func (s *Server) Handler() http.Handler {
	return s.serve(s.routes())
}

// routes is the declared REST surface; each feature owns its routes_*.go slice.
func (s *Server) routes() []route {
	return slices.Concat(s.authRoutes(), s.workspaceRoutes(), s.memberRoutes(), s.inviteRoutes(), s.teamRoutes(), s.adminRoutes(), s.chatRoutes(), s.fsRoutes(), s.resourceRoutes(), s.providerRoutes(), s.sshKeyRoutes(), s.homeFileRoutes(), s.terminalRoutes(), s.omoConfigRoutes(), s.agentSettingsRoutes(), s.nativeConfigRoutes(), s.toolRoutes(), s.toolAuthRoutes(), s.clientRoutes(), s.systemRoutes())
}

// serve registers public routes directly and every other route behind the
// session middleware and its policy guard.
func (s *Server) serve(routes []route) http.Handler {
	mux := http.NewServeMux()
	protected := http.NewServeMux()
	for _, rt := range routes {
		pattern := rt.method + " " + rt.pattern
		if rt.policy.kind == policyPublic {
			mux.Handle(pattern, rt.handler)
			continue
		}
		protected.Handle(pattern, s.guard(rt))
	}
	mux.Handle("/api/", s.sessions.Middleware(s.resolvePrincipal, protected))
	mux.Handle("/", s.staticHandler())
	return mux
}

func (s *Server) resolvePrincipal(userID string) (auth.Principal, bool) {
	if s.identities == nil {
		return localPrincipal(userID)
	}
	user, ok := s.identities.User(userID)
	if !ok || user.Disabled {
		return auth.Principal{}, false
	}
	return auth.Principal{UserID: user.ID, Admin: user.Admin}, true
}

func localPrincipal(userID string) (auth.Principal, bool) {
	if userID != "local" {
		return auth.Principal{}, false
	}
	return auth.Principal{UserID: userID, Admin: true}, true
}

func (s *Server) staticHandler() http.Handler {
	sub, err := fs.Sub(frontend.Dist, "dist")
	if err != nil {
		s.logger.Error("embedded frontend missing dist/", "err", err)
		return http.NotFoundHandler()
	}
	fileServer := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		cleaned := path.Clean(strings.TrimPrefix(r.URL.Path, "/"))
		if _, err := fs.Stat(sub, cleaned); err == nil {
			if strings.HasPrefix(cleaned, "assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			} else {
				w.Header().Set("Cache-Control", "no-cache")
			}
			fileServer.ServeHTTP(w, r)
			return
		}
		index, err := fs.ReadFile(sub, "index.html")
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		_, _ = w.Write(index)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if v != nil {
		_ = json.NewEncoder(w).Encode(v)
	}
}
func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
func decodeJSON(r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(nil, r.Body, 1<<20)
	return json.NewDecoder(r.Body).Decode(v)
}
func (s *Server) writeStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, cursorstore.ErrNotFound):
		writeError(w, http.StatusNotFound, "not found")
	default:
		s.logger.Error("store operation failed", "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
	}
}
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
