package api

import (
	"context"
	"fmt"
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/nativeconfig"
)

type NativeConfigController interface {
	ReadNativeConfig(context.Context, string, string) (accounts.NativeConfig, error)
	WriteNativeConfig(context.Context, accounts.NativeConfigWrite) (accounts.NativeConfig, error)
}

func (s *Server) nativeConfigRoutes() []route {
	return []route{
		{method: http.MethodGet, pattern: "/api/me/native-config/{kind}", policy: authenticatedPolicy, handler: s.handleReadNativeConfig},
		{method: http.MethodPut, pattern: "/api/me/native-config/{kind}", policy: authenticatedPolicy, handler: s.handleWriteNativeConfig},
		{method: http.MethodGet, pattern: "/api/admin/native-config/{kind}", policy: adminPolicy, handler: s.handleReadGlobalNativeConfig},
		{method: http.MethodPut, pattern: "/api/admin/native-config/{kind}", policy: adminPolicy, handler: s.handleWriteGlobalNativeConfig},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/native-config/{kind}", policy: projectPolicy(identity.RoleEditor), handler: s.handleReadProjectNativeConfig},
		{method: http.MethodPut, pattern: "/api/workspaces/{wsId}/native-config/{kind}", policy: projectPolicy(identity.RoleEditor), handler: s.handleWriteProjectNativeConfig},
	}
}

func (s *Server) handleReadNativeConfig(w http.ResponseWriter, r *http.Request) {
	principal, ok := auth.PrincipalFrom(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	kind := r.PathValue("kind")
	if s.cfg == nil || !s.cfg.MultiUser {
		if !principal.Admin {
			writeForbidden(w)
			return
		}
		config, err := s.readNativeConfigAt(nativeConfigLocation{base: s.omoHome, dirMode: 0o700, fileMode: 0o600}, kind)
		if err != nil {
			writeNativeConfigError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, config)
		return
	}
	if s.nativeConfigs == nil {
		writeError(w, http.StatusServiceUnavailable, "native config unavailable")
		return
	}
	config, err := s.nativeConfigs.ReadNativeConfig(r.Context(), principal.UserID, kind)
	if err != nil {
		writeNativeConfigError(w, err)
		return
	}
	if kind == "mcp" && s.omoHome != "" {
		defaults, err := s.readNativeConfigAt(nativeConfigLocation{base: s.omoHome}, "mcp")
		if err != nil {
			writeNativeConfigError(w, err)
			return
		}
		merged, err := nativeconfig.MergeMCP([]byte(defaults.Content), []byte(config.Content))
		if err != nil {
			writeNativeConfigError(w, fmt.Errorf("merge native MCP config: %w", nativeconfig.ErrInvalid))
			return
		}
		config.Content = string(merged)
		config.Exists = config.Exists || defaults.Exists
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) handleWriteNativeConfig(w http.ResponseWriter, r *http.Request) {
	principal, ok := auth.PrincipalFrom(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	request, ok := decodeNativeConfigRequest(w, r)
	if !ok {
		return
	}
	kind := r.PathValue("kind")
	if s.cfg == nil || !s.cfg.MultiUser {
		if !principal.Admin {
			writeForbidden(w)
			return
		}
		config, err := s.writeNativeConfigAt(nativeConfigLocation{base: s.omoHome, dirMode: 0o700, fileMode: 0o600}, kind, request.Content)
		if err != nil {
			writeNativeConfigError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, config)
		return
	}
	if s.nativeConfigs == nil {
		writeError(w, http.StatusServiceUnavailable, "native config unavailable")
		return
	}
	config, err := s.nativeConfigs.WriteNativeConfig(r.Context(), accounts.NativeConfigWrite{UserID: principal.UserID, Kind: kind, Content: request.Content})
	if err != nil {
		writeNativeConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) handleReadGlobalNativeConfig(w http.ResponseWriter, r *http.Request) {
	config, err := s.readNativeConfigAt(nativeConfigLocation{base: s.omoHome, fileMode: 0o600, dirMode: 0o700}, r.PathValue("kind"))
	if err != nil {
		writeNativeConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) handleWriteGlobalNativeConfig(w http.ResponseWriter, r *http.Request) {
	request, ok := decodeNativeConfigRequest(w, r)
	if !ok {
		return
	}
	config, err := s.writeNativeConfigAt(nativeConfigLocation{base: s.omoHome, fileMode: 0o600, dirMode: 0o700}, r.PathValue("kind"), request.Content)
	if err != nil {
		writeNativeConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) handleReadProjectNativeConfig(w http.ResponseWriter, r *http.Request) {
	config, err := s.readNativeConfigAt(nativeConfigLocation{base: projectFrom(r.Context()).workspace.Path, dirMode: s.newDirectoryMode(), fileMode: s.newFileMode(), projectACL: s.cfg != nil && s.cfg.MultiUser, project: true}, r.PathValue("kind"))
	if err != nil {
		writeNativeConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) handleWriteProjectNativeConfig(w http.ResponseWriter, r *http.Request) {
	request, ok := decodeNativeConfigRequest(w, r)
	if !ok {
		return
	}
	config, err := s.writeNativeConfigAt(nativeConfigLocation{base: projectFrom(r.Context()).workspace.Path, dirMode: s.newDirectoryMode(), fileMode: s.newFileMode(), projectACL: s.cfg != nil && s.cfg.MultiUser, project: true}, r.PathValue("kind"), request.Content)
	if err != nil {
		writeNativeConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}
