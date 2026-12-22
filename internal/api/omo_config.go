package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
)

// OmoConfigController edits a multi-user account's ~/.omo config as that user.
type OmoConfigController interface {
	ReadOmoConfig(context.Context, string) (omoconfig.Config, error)
	WriteOmoConfig(ctx context.Context, userID, content, revision string) (omoconfig.Config, error)
}

type omoConfigSaveRequest struct {
	Content  string `json:"content"`
	Revision string `json:"revision"`
}

// omoConfigLocation is a folder holding .omo and the modes for new entries.
type omoConfigLocation struct {
	base       string
	dirMode    os.FileMode
	fileMode   os.FileMode
	projectACL bool
}

var omoSchemaETag = func() string {
	sum := sha256.Sum256(omoconfig.SchemaGzip())
	return `"` + hex.EncodeToString(sum[:8]) + `"`
}()

func (s *Server) omoConfigRoutes() []route {
	return []route{
		{method: http.MethodGet, pattern: "/api/omo-config/schema", policy: authenticatedPolicy, handler: s.handleOmoConfigSchema},
		{method: http.MethodGet, pattern: "/api/me/omo-config", policy: authenticatedPolicy, handler: s.handleReadUserOmoConfig},
		{method: http.MethodPut, pattern: "/api/me/omo-config", policy: authenticatedPolicy, handler: s.handleWriteUserOmoConfig},
		{method: http.MethodGet, pattern: "/api/workspaces/{wsId}/omo-config", policy: projectPolicy(identity.RoleEditor), handler: s.handleReadProjectOmoConfig},
		{method: http.MethodPut, pattern: "/api/workspaces/{wsId}/omo-config", policy: projectPolicy(identity.RoleEditor), handler: s.handleWriteProjectOmoConfig},
	}
}

func (s *Server) handleOmoConfigSchema(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/schema+json")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("ETag", omoSchemaETag)
	w.Header().Add("Vary", "Accept-Encoding")
	if r.Header.Get("If-None-Match") == omoSchemaETag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		w.Header().Set("Content-Encoding", "gzip")
		_, _ = w.Write(omoconfig.SchemaGzip())
		return
	}
	schema, err := omoconfig.Schema()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "omo schema unavailable")
		return
	}
	_, _ = w.Write(schema)
}

func (s *Server) handleReadUserOmoConfig(w http.ResponseWriter, r *http.Request) {
	s.serveUserOmoConfig(w, r, func(ctx context.Context, userID string, local *omoConfigLocation) (omoconfig.Config, error) {
		if local != nil {
			return s.readOmoConfigAt(*local)
		}
		return s.omoConfigs.ReadOmoConfig(ctx, userID)
	})
}

func (s *Server) handleWriteUserOmoConfig(w http.ResponseWriter, r *http.Request) {
	request, ok := decodeOmoConfigSave(w, r)
	if !ok {
		return
	}
	s.serveUserOmoConfig(w, r, func(ctx context.Context, userID string, local *omoConfigLocation) (omoconfig.Config, error) {
		if local != nil {
			return s.writeOmoConfigAt(*local, request)
		}
		return s.omoConfigs.WriteOmoConfig(ctx, userID, request.Content, request.Revision)
	})
}

// serveUserOmoConfig routes multi-user accounts to their own home. Otherwise
// the one engine runs as the server user, so only an admin may edit its config.
func (s *Server) serveUserOmoConfig(
	w http.ResponseWriter, r *http.Request,
	run func(context.Context, string, *omoConfigLocation) (omoconfig.Config, error),
) {
	principal, ok := auth.PrincipalFrom(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	var local *omoConfigLocation
	switch {
	case s.cfg != nil && s.cfg.MultiUser:
		if s.omoConfigs == nil {
			writeError(w, http.StatusServiceUnavailable, "omo config unavailable")
			return
		}
	case !principal.Admin:
		writeForbidden(w)
		return
	case s.omoHome == "":
		writeError(w, http.StatusServiceUnavailable, "omo config unavailable")
		return
	default:
		local = &omoConfigLocation{base: s.omoHome, dirMode: 0o700, fileMode: 0o600}
	}
	config, err := run(r.Context(), principal.UserID, local)
	if err != nil {
		writeOmoConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) handleReadProjectOmoConfig(w http.ResponseWriter, r *http.Request) {
	config, err := s.readOmoConfigAt(s.projectOmoConfigLocation(r))
	if err != nil {
		writeOmoConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) handleWriteProjectOmoConfig(w http.ResponseWriter, r *http.Request) {
	request, ok := decodeOmoConfigSave(w, r)
	if !ok {
		return
	}
	config, err := s.writeOmoConfigAt(s.projectOmoConfigLocation(r), request)
	if err != nil {
		writeOmoConfigError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, config)
}

func (s *Server) projectOmoConfigLocation(r *http.Request) omoConfigLocation {
	multiUser := s.cfg != nil && s.cfg.MultiUser
	return omoConfigLocation{
		base: projectFrom(r.Context()).workspace.Path, dirMode: s.newDirectoryMode(), fileMode: s.newFileMode(),
		projectACL: multiUser,
	}
}

func (s *Server) readOmoConfigAt(location omoConfigLocation) (omoconfig.Config, error) {
	s.omoConfigMu.Lock()
	defer s.omoConfigMu.Unlock()
	config, dir, err := openOmoConfig(location.base)
	if dir != nil {
		_ = dir.Close()
	}
	return config, err
}

func (s *Server) writeOmoConfigAt(location omoConfigLocation, request omoConfigSaveRequest) (omoconfig.Config, error) {
	if err := omoconfig.ValidateSchema([]byte(request.Content)); err != nil {
		return omoconfig.Config{}, err
	}
	s.omoConfigMu.Lock()
	defer s.omoConfigMu.Unlock()
	current, dir, err := openOmoConfig(location.base)
	if err != nil {
		return omoconfig.Config{}, err
	}
	if current.Revision != request.Revision {
		if dir != nil {
			_ = dir.Close()
		}
		return omoconfig.Config{}, omoconfig.ErrConflict
	}
	if dir == nil {
		if dir, err = createOmoDir(location); err != nil {
			return omoconfig.Config{}, err
		}
	}
	defer dir.Close()
	mode := location.fileMode
	if info, err := dir.Lstat(filepath.Base(current.Path)); err == nil {
		mode = info.Mode().Perm()
	}
	if err := writeFileAtomicAt(atomicFileDestination{
		root: dir, path: filepath.Base(current.Path), mode: mode, inheritDefaultACL: location.projectACL,
	}, []byte(request.Content)); err != nil {
		return omoconfig.Config{}, err
	}
	return omoconfig.Config{
		Path: current.Path, Exists: true, Content: request.Content,
		Revision: omoconfig.Revision([]byte(request.Content), true),
	}, nil
}

// openOmoConfig reads base/.omo's config; a nil root means .omo is absent.
func openOmoConfig(base string) (omoconfig.Config, *os.Root, error) {
	dirPath := filepath.Join(base, omoconfig.DirName)
	info, err := os.Lstat(dirPath)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return omoconfig.Config{Path: filepath.Join(dirPath, omoconfig.FileName)}, nil, nil
	case err != nil:
		return omoconfig.Config{}, nil, err
	case info.Mode()&fs.ModeSymlink != 0:
		return omoconfig.Config{}, nil, omoconfig.ErrSymlink
	case !info.IsDir():
		return omoconfig.Config{}, nil, fs.ErrInvalid
	}
	dir, err := os.OpenRoot(dirPath)
	if err != nil {
		return omoconfig.Config{}, nil, err
	}
	kind := func(name string) (fs.FileMode, bool) {
		entry, err := dir.Lstat(name)
		if err != nil {
			return 0, false
		}
		return entry.Mode(), true
	}
	name := omoconfig.PickFileName(func(name string) bool {
		_, ok := kind(name)
		return ok
	})
	config := omoconfig.Config{Path: filepath.Join(dirPath, name)}
	mode, exists := kind(name)
	if !exists {
		return config, dir, nil
	}
	if mode&fs.ModeSymlink != 0 {
		_ = dir.Close()
		return omoconfig.Config{}, nil, omoconfig.ErrSymlink
	}
	if !mode.IsRegular() {
		_ = dir.Close()
		return omoconfig.Config{}, nil, fs.ErrInvalid
	}
	content, err := readOmoConfigFile(dir, name)
	if err != nil {
		_ = dir.Close()
		return omoconfig.Config{}, nil, err
	}
	config.Exists = true
	config.Content = string(content)
	config.Revision = omoconfig.Revision(content, true)
	return config, dir, nil
}

func readOmoConfigFile(dir *os.Root, name string) ([]byte, error) {
	file, err := dir.Open(name)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	content, err := io.ReadAll(io.LimitReader(file, omoconfig.MaxBytes+1))
	if err != nil {
		return nil, err
	}
	if len(content) > omoconfig.MaxBytes {
		return nil, omoconfig.ErrTooLarge
	}
	return content, nil
}

func createOmoDir(location omoConfigLocation) (*os.Root, error) {
	base, err := os.OpenRoot(location.base)
	if err != nil {
		return nil, err
	}
	defer base.Close()
	if err := base.Mkdir(omoconfig.DirName, location.dirMode); err != nil && !errors.Is(err, fs.ErrExist) {
		return nil, err
	}
	if info, err := base.Lstat(omoconfig.DirName); err != nil {
		return nil, err
	} else if !info.IsDir() {
		return nil, omoconfig.ErrSymlink
	}
	return base.OpenRoot(omoconfig.DirName)
}

func decodeOmoConfigSave(w http.ResponseWriter, r *http.Request) (omoConfigSaveRequest, bool) {
	// JSON escaping can inflate content up to 6x; Validate enforces the real cap.
	r.Body = http.MaxBytesReader(w, r.Body, 6*omoconfig.MaxBytes+4096)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var request omoConfigSaveRequest
	var trailing json.RawMessage
	if err := decoder.Decode(&request); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			writeOmoConfigCode(w, http.StatusRequestEntityTooLarge, "config_too_large")
			return request, false
		}
		writeOmoConfigCode(w, http.StatusBadRequest, "invalid_request")
		return request, false
	}
	if decoder.Decode(&trailing) != io.EOF {
		writeOmoConfigCode(w, http.StatusBadRequest, "invalid_request")
		return request, false
	}
	return request, true
}

func writeOmoConfigError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, omoconfig.ErrInvalid):
		var validationErr *omoconfig.ValidationError
		if errors.As(err, &validationErr) {
			writeJSON(w, http.StatusBadRequest, map[string]string{
				"error": "invalid_config", "code": "invalid_config",
				"message": "invalid config value at " + validationErr.Path,
			})
			return
		}
		writeOmoConfigCode(w, http.StatusBadRequest, "invalid_config")
	case errors.Is(err, omoconfig.ErrTooLarge):
		writeOmoConfigCode(w, http.StatusRequestEntityTooLarge, "config_too_large")
	case errors.Is(err, omoconfig.ErrConflict):
		writeOmoConfigCode(w, http.StatusConflict, "config_changed")
	case errors.Is(err, omoconfig.ErrSymlink), errors.Is(err, fs.ErrInvalid):
		writeOmoConfigCode(w, http.StatusConflict, "config_not_a_file")
	case errors.Is(err, accounts.ErrLocalUser):
		writeOmoConfigCode(w, http.StatusConflict, "no_account")
	case errors.Is(err, accounts.ErrProvisioning):
		writeOmoConfigCode(w, http.StatusConflict, "account_not_ready")
	default:
		writeError(w, http.StatusInternalServerError, "omo config operation failed")
	}
}

func writeOmoConfigCode(w http.ResponseWriter, status int, code string) {
	writeJSON(w, status, map[string]string{"error": code, "code": code})
}
