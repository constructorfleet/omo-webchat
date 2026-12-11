package api

import (
	"context"
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
)

// AgentSettingsController edits a user's global agent settings as that user.
type AgentSettingsController interface {
	ReadAgentSettings(context.Context, string) (accounts.AgentSettings, error)
	WriteAgentSettings(context.Context, string, string, string) (accounts.AgentSettings, error)
}

func (s *Server) agentSettingsRoutes() []route {
	return []route{
		{method: http.MethodGet, pattern: "/api/me/agent-settings", policy: authenticatedPolicy, handler: s.handleReadAgentSettings},
		{method: http.MethodPut, pattern: "/api/me/agent-settings", policy: authenticatedPolicy, handler: s.handleWriteAgentSettings},
	}
}

func (s *Server) handleReadAgentSettings(w http.ResponseWriter, r *http.Request) {
	s.serveUserAgentSettings(w, r, func(ctx context.Context, userID string, home string) (accounts.AgentSettings, error) {
		if home != "" {
			return readAgentSettingsAt(home)
		}
		return s.agentSettings.ReadAgentSettings(ctx, userID)
	})
}

func (s *Server) handleWriteAgentSettings(w http.ResponseWriter, r *http.Request) {
	request, ok := decodeOmoConfigSave(w, r)
	if !ok {
		return
	}
	if err := omoconfig.Validate([]byte(request.Content)); err != nil {
		writeOmoConfigError(w, err)
		return
	}
	s.serveUserAgentSettings(w, r, func(ctx context.Context, userID string, home string) (accounts.AgentSettings, error) {
		if home != "" {
			return writeAgentSettingsAt(home, request)
		}
		return s.agentSettings.WriteAgentSettings(ctx, userID, request.Content, request.Revision)
	})
}

func (s *Server) serveUserAgentSettings(
	w http.ResponseWriter, r *http.Request,
	run func(context.Context, string, string) (accounts.AgentSettings, error),
) {
	principal, ok := auth.PrincipalFrom(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	home := ""
	if s.cfg != nil && s.cfg.MultiUser {
		if s.agentSettings == nil {
			writeError(w, http.StatusServiceUnavailable, "agent settings unavailable")
			return
		}
	} else {
		if !principal.Admin {
			writeForbidden(w)
			return
		}
		if s.omoHome == "" {
			writeError(w, http.StatusServiceUnavailable, "agent settings unavailable")
			return
		}
		home = s.omoHome
	}
	s.agentSettingsMu.Lock()
	defer s.agentSettingsMu.Unlock()
	settings, err := run(r.Context(), principal.UserID, home)
	if err != nil {
		writeOmoConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, settings)
}
