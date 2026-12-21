package api

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
)

type omoConfigStub struct {
	users chan string
	err   error
}

func (s omoConfigStub) ReadOmoConfig(_ context.Context, userID string) (omoconfig.Config, error) {
	s.users <- userID
	return omoconfig.Config{Path: "/home/" + userID + "/.omo/omo.jsonc"}, s.err
}

func (s omoConfigStub) WriteOmoConfig(_ context.Context, userID, content, _ string) (omoconfig.Config, error) {
	s.users <- userID
	return omoconfig.Config{Exists: true, Content: content}, s.err
}

func newOmoConfigServer(t *testing.T, cfg *config.Config, stub OmoConfigController, home string) authzFixture {
	t.Helper()
	fixture := newAuthzFixture(t)
	fixture.server = New(t.Context(), cfg, fixture.cursors, fixture.server.sessions, nil, http.NotFoundHandler(),
		slog.New(slog.NewTextHandler(io.Discard, nil)), WithIdentity(fixture.identities, fixture.server.authorizer),
		WithOmoConfig(stub, home))
	return fixture
}

func (f authzFixture) omoConfigRequest(method, path, user, body string) *httptest.ResponseRecorder {
	return serveAs(f.server.Handler(), f.tokens[user], httptest.NewRequest(method, path, strings.NewReader(body)))
}

func decodeOmoConfig(t *testing.T, response *httptest.ResponseRecorder) omoconfig.Config {
	t.Helper()
	var config omoconfig.Config
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &config) != nil {
		t.Fatalf("response = %d %s", response.Code, response.Body.String())
	}
	return config
}

func saveBody(content, revision string) string {
	body, _ := json.Marshal(omoConfigSaveRequest{Content: content, Revision: revision})
	return string(body)
}

func TestUserOmoConfigOutsideMultiUserIsTheServerHomeForAdminsOnly(t *testing.T) {
	home := t.TempDir()
	f := newOmoConfigServer(t, &config.Config{}, nil, home)

	if response := f.omoConfigRequest(http.MethodGet, "/api/me/omo-config", "editor", ""); response.Code != http.StatusForbidden {
		t.Fatalf("non-admin read = %d", response.Code)
	}
	initial := decodeOmoConfig(t, f.omoConfigRequest(http.MethodGet, "/api/me/omo-config", "admin", ""))
	if initial.Exists || initial.Path != filepath.Join(home, ".omo", "omo.jsonc") {
		t.Fatalf("initial = %+v", initial)
	}
	saved := decodeOmoConfig(t, f.omoConfigRequest(http.MethodPut, "/api/me/omo-config", "admin", saveBody("{ // c\n}", "")))
	info, err := os.Stat(filepath.Join(home, ".omo", "omo.jsonc"))
	if err != nil {
		t.Fatalf("written file: %v", err)
	}
	// Windows has no POSIX permission bits.
	if runtime.GOOS != "windows" {
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("omo.jsonc mode = %o", info.Mode().Perm())
		}
		if dir, _ := os.Stat(filepath.Join(home, ".omo")); dir.Mode().Perm() != 0o700 {
			t.Fatalf("~/.omo mode = %o", dir.Mode().Perm())
		}
	}
	if response := f.omoConfigRequest(http.MethodPut, "/api/me/omo-config", "admin", saveBody("{}", "")); response.Code != http.StatusConflict ||
		!strings.Contains(response.Body.String(), "config_changed") {
		t.Fatalf("stale save = %d %s", response.Code, response.Body.String())
	}
	if response := f.omoConfigRequest(http.MethodPut, "/api/me/omo-config", "admin", saveBody("{", saved.Revision)); response.Code != http.StatusBadRequest ||
		!strings.Contains(response.Body.String(), "invalid_config") {
		t.Fatalf("invalid save = %d %s", response.Code, response.Body.String())
	}
}

func TestUserOmoConfigInMultiUserActsForTheSignedInUser(t *testing.T) {
	stub := omoConfigStub{users: make(chan string, 2)}
	f := newOmoConfigServer(t, &config.Config{MultiUser: true}, stub, t.TempDir())

	decodeOmoConfig(t, f.omoConfigRequest(http.MethodGet, "/api/me/omo-config", "editor", ""))
	decodeOmoConfig(t, f.omoConfigRequest(http.MethodPut, "/api/me/omo-config", "editor", saveBody("{}", "")))
	for range 2 {
		if user := <-stub.users; user != "editor" {
			t.Fatalf("controller user = %q", user)
		}
	}
	f = newOmoConfigServer(t, &config.Config{MultiUser: true}, omoConfigStub{users: make(chan string, 1), err: accounts.ErrLocalUser}, "")
	if response := f.omoConfigRequest(http.MethodGet, "/api/me/omo-config", "admin", ""); response.Code != http.StatusConflict ||
		!strings.Contains(response.Body.String(), "no_account") {
		t.Fatalf("local admin = %d %s", response.Code, response.Body.String())
	}
}

func TestUserOmoConfigDoesNotAcceptAnotherUsersPath(t *testing.T) {
	stub := omoConfigStub{users: make(chan string, 1)}
	f := newOmoConfigServer(t, &config.Config{MultiUser: true}, stub, "")

	response := f.omoConfigRequest(http.MethodGet, "/api/users/admin/omo-config", "editor", "")
	if response.Code != http.StatusNotFound {
		t.Fatalf("another user's config path = %d %s", response.Code, response.Body.String())
	}
	select {
	case user := <-stub.users:
		t.Fatalf("unexpected config read for %q", user)
	default:
	}
}

func TestProjectOmoConfigWritesTheProjectFolder(t *testing.T) {
	f := newOmoConfigServer(t, &config.Config{}, nil, "")
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(workspace.Path, ".omo", "omo.jsonc")

	initial := decodeOmoConfig(t, f.omoConfigRequest(http.MethodGet, "/api/workspaces/ws-matrix/omo-config", "editor", ""))
	if initial.Exists || initial.Path != target {
		t.Fatalf("initial = %+v", initial)
	}
	content := `{"categories": {"quick": {"model": "a/b"}}}`
	saved := decodeOmoConfig(t, f.omoConfigRequest(http.MethodPut, "/api/workspaces/ws-matrix/omo-config", "editor", saveBody(content, "")))
	if written, err := os.ReadFile(target); err != nil || string(written) != content {
		t.Fatalf("written = %q, %v", written, err)
	}
	reread := decodeOmoConfig(t, f.omoConfigRequest(http.MethodGet, "/api/workspaces/ws-matrix/omo-config", "owner", ""))
	if reread.Revision != saved.Revision || reread.Content != content {
		t.Fatalf("reread = %+v", reread)
	}
}

func TestProjectOmoConfigRejectsSchemaInvalidEnum(t *testing.T) {
	f := newOmoConfigServer(t, &config.Config{}, nil, "")
	response := f.omoConfigRequest(
		http.MethodPut,
		"/api/workspaces/ws-matrix/omo-config",
		"editor",
		saveBody(`{"task":{"host_shard_prewarm":"not-a-mode"}}`, ""),
	)
	if response.Code != http.StatusBadRequest ||
		!strings.Contains(response.Body.String(), "invalid_config") ||
		!strings.Contains(response.Body.String(), "task.host_shard_prewarm") {
		t.Fatalf("invalid schema config = %d %s, want 400 naming task.host_shard_prewarm", response.Code, response.Body.String())
	}
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(workspace.Path, ".omo", omoconfig.FileName)); !os.IsNotExist(err) {
		t.Fatalf("schema-invalid config reached disk: %v", err)
	}
}

func TestProjectOmoConfigRefusesSymlinks(t *testing.T) {
	f := newOmoConfigServer(t, &config.Config{}, nil, "")
	workspace, err := f.cursors.GetWorkspace("ws-matrix")
	if err != nil {
		t.Fatal(err)
	}
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(workspace.Path, ".omo")); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{http.MethodGet, http.MethodPut} {
		response := f.omoConfigRequest(method, "/api/workspaces/ws-matrix/omo-config", "editor", saveBody("{}", ""))
		if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "config_not_a_file") {
			t.Fatalf("%s through symlinked .omo = %d %s", method, response.Code, response.Body.String())
		}
	}
	if entries, _ := os.ReadDir(outside); len(entries) != 0 {
		t.Fatalf("wrote through the symlink: %v", entries)
	}
}

func TestOmoConfigSchemaServesGzipOrPlain(t *testing.T) {
	f := newOmoConfigServer(t, &config.Config{}, nil, "")
	request := httptest.NewRequest(http.MethodGet, "/api/omo-config/schema", nil)
	request.Header.Set("Accept-Encoding", "gzip")
	response := serveAs(f.server.Handler(), f.tokens["follower"], request)
	if response.Code != http.StatusOK || response.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("gzip schema = %d %v", response.Code, response.Header())
	}
	reader, err := gzip.NewReader(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if plain, err := io.ReadAll(reader); err != nil || !json.Valid(plain) {
		t.Fatalf("decoded schema invalid: %v", err)
	}
	plain := serveAs(f.server.Handler(), f.tokens["follower"], httptest.NewRequest(http.MethodGet, "/api/omo-config/schema", nil))
	if plain.Header().Get("Content-Encoding") != "" || !json.Valid(plain.Body.Bytes()) {
		t.Fatalf("plain schema = %v", plain.Header())
	}
	cached := httptest.NewRequest(http.MethodGet, "/api/omo-config/schema", nil)
	cached.Header.Set("If-None-Match", plain.Header().Get("ETag"))
	if response := serveAs(f.server.Handler(), f.tokens["follower"], cached); response.Code != http.StatusNotModified {
		t.Fatalf("revalidated schema = %d", response.Code)
	}
}
