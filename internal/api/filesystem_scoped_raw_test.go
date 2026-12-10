package api

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func rawFileURL(path string) string {
	return "/api/workspaces/ws-matrix/fs/raw?path=" + url.QueryEscape(path)
}

func TestProjectRawFile_ServesMediaInlineWithSafetyHeaders(t *testing.T) {
	fixture, projectPath, _ := newProjectFSFixture(t)
	svg := `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`
	if err := os.WriteFile(filepath.Join(projectPath, "logo.SVG"), []byte(svg), 0o644); err != nil {
		t.Fatal(err)
	}
	rec := projectFSRequest(t, fixture, "editor", http.MethodGet, rawFileURL(filepath.Join(projectPath, "logo.SVG")), "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
	}
	for header, want := range map[string]string{
		"Content-Type":            "image/svg+xml",
		"X-Content-Type-Options":  "nosniff",
		"Content-Security-Policy": rawFileCSP,
	} {
		if got := rec.Header().Get(header); got != want {
			t.Errorf("%s = %q, want %q", header, got, want)
		}
	}
	if got := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "inline;") {
		t.Errorf("Content-Disposition = %q, want inline", got)
	}
	if rec.Body.String() != svg {
		t.Errorf("body = %q", rec.Body.String())
	}
}

func TestProjectRawFile_ForcesDownloadForUnknownTypes(t *testing.T) {
	fixture, projectPath, _ := newProjectFSFixture(t)
	if err := os.WriteFile(filepath.Join(projectPath, "page.html"), []byte("<script>alert(1)</script>"), 0o644); err != nil {
		t.Fatal(err)
	}
	rec := projectFSRequest(t, fixture, "editor", http.MethodGet, rawFileURL(filepath.Join(projectPath, "page.html")), "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Type"); got != "application/octet-stream" {
		t.Errorf("Content-Type = %q", got)
	}
	if got := rec.Header().Get("Content-Disposition"); !strings.HasPrefix(got, "attachment;") {
		t.Errorf("Content-Disposition = %q, want attachment", got)
	}
	if got := rec.Header().Get("Content-Security-Policy"); got != rawFileCSP {
		t.Errorf("Content-Security-Policy = %q", got)
	}
}

func TestProjectRawFile_SupportsRangeRequests(t *testing.T) {
	fixture, projectPath, _ := newProjectFSFixture(t)
	if err := os.WriteFile(filepath.Join(projectPath, "clip.mp4"), []byte("0123456789"), 0o644); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodGet, rawFileURL(filepath.Join(projectPath, "clip.mp4")), nil)
	request.Header.Set("Range", "bytes=2-5")
	rec := serveAs(fixture.server.Handler(), fixture.tokens["editor"], request)
	if rec.Code != http.StatusPartialContent {
		t.Fatalf("status %d body %s", rec.Code, rec.Body.String())
	}
	if got := rec.Body.String(); got != "2345" {
		t.Errorf("body = %q, want 2345", got)
	}
	if got := rec.Header().Get("Content-Range"); got != "bytes 2-5/10" {
		t.Errorf("Content-Range = %q", got)
	}
	if got := rec.Header().Get("Content-Type"); got != "video/mp4" {
		t.Errorf("Content-Type = %q", got)
	}
}

func TestProjectRawFile_RequiresProjectFilePermission(t *testing.T) {
	fixture, projectPath, _ := newProjectFSFixture(t)
	endpoint := rawFileURL(filepath.Join(projectPath, "note.txt"))
	for userID, status := range map[string]int{
		"admin":    http.StatusOK,
		"owner":    http.StatusOK,
		"editor":   http.StatusOK,
		"follower": http.StatusForbidden,
		"outsider": http.StatusNotFound,
	} {
		rec := projectFSRequest(t, fixture, userID, http.MethodGet, endpoint, "")
		if rec.Code != status {
			t.Errorf("raw as %s: status %d, want %d", userID, rec.Code, status)
		}
	}
}

func TestProjectRawFile_RejectsPathsOutsideProjectAndDirectories(t *testing.T) {
	fixture, projectPath, outsidePath := newProjectFSFixture(t)
	if err := os.Symlink(filepath.Join(outsidePath, "secret.txt"), filepath.Join(projectPath, "escape.png")); err != nil {
		t.Fatal(err)
	}
	for name, test := range map[string]struct {
		path   string
		status int
	}{
		"outside":   {path: filepath.Join(outsidePath, "secret.txt"), status: http.StatusBadRequest},
		"dotdot":    {path: filepath.Join(projectPath, "..", "outside", "secret.txt"), status: http.StatusBadRequest},
		"symlink":   {path: filepath.Join(projectPath, "escape.png"), status: http.StatusBadRequest},
		"directory": {path: projectPath, status: http.StatusBadRequest},
		"missing":   {path: filepath.Join(projectPath, "nope.png"), status: http.StatusNotFound},
	} {
		rec := projectFSRequest(t, fixture, "editor", http.MethodGet, rawFileURL(test.path), "")
		if rec.Code != test.status {
			t.Errorf("%s: status %d body %q, want %d", name, rec.Code, rec.Body.String(), test.status)
		}
		if strings.Contains(rec.Body.String(), "outside secret") {
			t.Errorf("%s: leaked outside file", name)
		}
	}
}
