package api

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPrivateRuntimeFilesystem_refuses_reads_when_paths_are_private(t *testing.T) {
	for _, prefix := range []string{"/api/fs/", "/api/workspaces/ws-matrix/fs/"} {
		for _, action := range []string{"read", "download"} {
			for _, relative := range []string{".omo/webchat-runtime/v1/owner/chat/canary", ".omo/agent/sessions/webchat-runtime/canary", "alias/v1/owner/chat/canary"} {
				t.Run(prefix+action+relative, func(t *testing.T) {
					// Given: readable canaries so the route, not chmod, must deny access.
					fixture, project, _ := newProjectFSFixture(t)
					for _, path := range []string{".omo/webchat-runtime/v1/owner/chat/canary", ".omo/agent/sessions/webchat-runtime/canary"} {
						full := filepath.Join(project, path)
						if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
							t.Fatal(err)
						}
						if err := os.WriteFile(full, []byte("private-canary"), 0o644); err != nil {
							t.Fatal(err)
						}
					}
					if err := os.Symlink(filepath.Join(project, ".omo", "webchat-runtime"), filepath.Join(project, "alias")); err != nil {
						t.Fatal(err)
					}
					// When: an admin reaches the path through a filesystem route.
					response := projectFSRequest(t, fixture, "admin", http.MethodGet, prefix+action+"?path="+url.QueryEscape(filepath.Join(project, relative)), "")
					// Then: no private content is disclosed.
					if response.Code < 400 || strings.Contains(response.Body.String(), "private-canary") {
						t.Fatalf("private read = %d %s", response.Code, response.Body.String())
					}
				})
			}
		}
	}
}

func TestPrivateRuntimeFilesystem_filters_private_files_when_search_starts_at_namespace_ancestor(t *testing.T) {
	for _, prefix := range []string{"/api/fs/", "/api/workspaces/ws-matrix/fs/"} {
		for _, ancestor := range []string{".omo", ".omo/agent", ".omo/agent/sessions"} {
			for _, query := range []string{"canary", ""} {
				t.Run(prefix+ancestor+"/q="+query, func(t *testing.T) {
					// Given: readable private canaries and ordinary public .omo config.
					fixture, project, _ := newProjectFSFixture(t)
					for _, relative := range []string{
						".omo/webchat-runtime/v1/owner/chat/private-canary.txt",
						".omo/agent/sessions/webchat-runtime/v1/owner/chat/private-canary.jsonl",
						filepath.Join(ancestor, "public-canary.config"),
					} {
						path := filepath.Join(project, relative)
						if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
							t.Fatal(err)
						}
						if err := os.WriteFile(path, []byte("readable fixture"), 0o644); err != nil {
							t.Fatal(err)
						}
					}
					params := url.Values{"path": {filepath.Join(project, ancestor)}, "q": {query}}
					// When: authenticated HTTP search or recent-file search starts at an ancestor.
					response := projectFSRequest(t, fixture, "admin", http.MethodGet, prefix+"search?"+params.Encode(), "")
					// Then: only the public config is discoverable, with its rooted relative path.
					if response.Code != http.StatusOK {
						t.Fatalf("search status = %d: %s", response.Code, response.Body.String())
					}
					var body struct {
						Results []fileSearchResult `json:"results"`
					}
					if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
						t.Fatal(err)
					}
					if len(body.Results) != 1 || body.Results[0].Name != "public-canary.config" || body.Results[0].Path != "public-canary.config" {
						t.Fatalf("search exposed private files or hid public config: %+v", body.Results)
					}
				})
			}
		}
	}
}

func TestPrivateRuntimeFilesystem_preserves_configuration_when_searching(t *testing.T) {
	// Given: private runtime beside searchable public .omo configuration.
	fixture, project, _ := newProjectFSFixture(t)
	for _, path := range []string{".omo/webchat-runtime/secret-canary", ".omo/skills/public-canary"} {
		full := filepath.Join(project, path)
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	// When: an editor searches their shared project.
	response := projectFSRequest(t, fixture, "editor", http.MethodGet, "/api/workspaces/ws-matrix/fs/search?q=canary", "")
	// Then: only ordinary configuration is discoverable.
	if response.Code != http.StatusOK || strings.Contains(response.Body.String(), "secret-canary") || !strings.Contains(response.Body.String(), "public-canary") {
		t.Fatalf("search = %d %s", response.Code, response.Body.String())
	}
}
