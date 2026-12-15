package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"testing"
)

// newSystemFSFixture roots the admin system browser at <tmp>/system, with a
// sibling <tmp>/outside it must never reach and a symlink pointing there.
func newSystemFSFixture(t *testing.T) (authzFixture, string, string) {
	t.Helper()
	fixture := newAuthzFixture(t)
	// The server answers with the canonical root (no 8.3 names or symlinked
	// temp dirs), so the expected paths start from the same form.
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	root, outside := filepath.Join(base, "system"), filepath.Join(base, "outside")
	for _, dir := range []string{filepath.Join(root, "etc"), outside} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "etc", "hosts"), []byte("127.0.0.1 localhost\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(outside, "secret.txt"), []byte("outside secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "escape")); err != nil {
		t.Fatal(err)
	}
	fixture.server.cfg.SystemFilesRoot = root
	return fixture, root, outside
}

func systemFSPath(route, path string) string {
	return "/api/admin/fs/" + route + "?path=" + url.QueryEscape(path)
}

func TestSystemFS_AdminListsAbsolutePathsAndOthersAreForbidden(t *testing.T) {
	fixture, root, _ := newSystemFSFixture(t)
	for _, userID := range matrixUsers {
		response := projectFSRequest(t, fixture, userID, http.MethodGet, systemFSPath("list", ""), "")
		want := http.StatusForbidden
		if userID == "admin" {
			want = http.StatusOK
		}
		if response.Code != want {
			t.Fatalf("%s list = %d %s, want %d", userID, response.Code, response.Body.String(), want)
		}
	}
	response := projectFSRequest(t, fixture, "admin", http.MethodGet, systemFSPath("list", filepath.Join(root, "etc")), "")
	var listing struct {
		Path    string     `json:"path"`
		Parent  string     `json:"parent"`
		Entries []dirEntry `json:"entries"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &listing); err != nil {
		t.Fatal(err)
	}
	if listing.Path != filepath.Join(root, "etc") || listing.Parent != root || len(listing.Entries) != 1 || listing.Entries[0].Name != "hosts" {
		t.Fatalf("listing = %+v", listing)
	}
}

func TestSystemFS_RejectsTraversalAndSymlinkEscape(t *testing.T) {
	fixture, root, outside := newSystemFSFixture(t)
	for name, path := range map[string]string{
		"dot-dot":          "../outside/secret.txt",
		"absolute outside": filepath.Join(outside, "secret.txt"),
		"symlink escape":   filepath.Join(root, "escape", "secret.txt"),
	} {
		for _, route := range []string{"read", "raw", "download"} {
			response := projectFSRequest(t, fixture, "admin", http.MethodGet, systemFSPath(route, path), "")
			if response.Code != http.StatusForbidden {
				t.Errorf("%s %s = %d %s, want 403", name, route, response.Code, response.Body.String())
			}
		}
		write := projectFSRequest(t, fixture, "admin", http.MethodPost, systemFSPath("write", path), `{"content":"x"}`)
		remove := projectFSRequest(t, fixture, "admin", http.MethodDelete, systemFSPath("entry", path), "")
		if write.Code != http.StatusForbidden || remove.Code != http.StatusForbidden {
			t.Errorf("%s write = %d, delete = %d, want 403", name, write.Code, remove.Code)
		}
	}
	if data, err := os.ReadFile(filepath.Join(outside, "secret.txt")); err != nil || string(data) != "outside secret" {
		t.Fatalf("outside file changed: %q %v", data, err)
	}
	missing := projectFSRequest(t, fixture, "admin", http.MethodGet, systemFSPath("read", filepath.Join(root, "absent.txt")), "")
	if missing.Code != http.StatusNotFound {
		t.Fatalf("missing read = %d, want 404", missing.Code)
	}
}

func TestSystemFS_WriteMkdirAndDelete(t *testing.T) {
	fixture, root, _ := newSystemFSFixture(t)
	target := filepath.Join(root, "etc", "motd")
	if response := projectFSRequest(t, fixture, "admin", http.MethodPost, systemFSPath("write", target), `{"content":"hello"}`); response.Code != http.StatusNoContent {
		t.Fatalf("write = %d %s", response.Code, response.Body.String())
	}
	if data, _ := os.ReadFile(target); string(data) != "hello" {
		t.Fatalf("written content = %q", data)
	}
	body := `{"path":` + strconv.Quote(root) + `,"name":"srv"}`
	if response := projectFSRequest(t, fixture, "admin", http.MethodPost, "/api/admin/fs/mkdir", body); response.Code != http.StatusCreated {
		t.Fatalf("mkdir = %d %s", response.Code, response.Body.String())
	}
	if info, err := os.Stat(filepath.Join(root, "srv")); err != nil || !info.IsDir() {
		t.Fatalf("mkdir did not create a directory: %v", err)
	}
	for _, test := range []struct {
		path   string
		status int
	}{
		{path: filepath.Join(root, "etc"), status: http.StatusNoContent},
		{path: filepath.Join(root, "etc"), status: http.StatusNotFound},
		{path: root, status: http.StatusBadRequest},
		{path: filepath.Join(root, "escape"), status: http.StatusForbidden},
	} {
		if response := projectFSRequest(t, fixture, "admin", http.MethodDelete, systemFSPath("entry", test.path), ""); response.Code != test.status {
			t.Fatalf("delete %s = %d %s, want %d", test.path, response.Code, response.Body.String(), test.status)
		}
	}
	if _, err := os.Stat(filepath.Join(root, "etc")); !os.IsNotExist(err) {
		t.Fatalf("deleted directory still exists: %v", err)
	}
}
