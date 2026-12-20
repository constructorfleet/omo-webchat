//go:build darwin || linux

package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/config"
)

// Exercise the real HTTP/auth/router path against a recognized global install.
// A managed single-user server must refuse before the package manager starts.
func TestSystemUpdateHTTPManagedSingleUserRefusesPackageManager(t *testing.T) {
	base, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	prefix := filepath.Join(base, "node installation")
	root := filepath.Join(prefix, "lib", "node_modules", "omo-ai")
	entry := filepath.Join(root, "bin", "omo.js")
	launcher := filepath.Join(prefix, "bin", "omo")
	npm := filepath.Join(prefix, "lib", "node_modules", "npm", "bin", "npm-cli.js")
	argvPath := filepath.Join(base, "argv")
	write := func(path, body string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(body), 0700); err != nil {
			t.Fatal(err)
		}
	}
	write(entry, "#!/bin/sh\nexit 99\n")
	write(filepath.Join(root, "package.json"), `{"name":"omo-ai","version":"5.1.4"}`)
	write(launcher, "#!/bin/sh\n# entry: "+entry+"\nexit 99\n")
	write(npm, "// never executed by the fixture\n")
	write(filepath.Join(prefix, "bin", "node"),
		"#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$WEBCHAT_UPDATE_TEST_ARGV\"\n")
	poison := filepath.Join(base, "unrelated-path")
	for _, name := range []string{"omo", "npm", "node", "bun", "senpi"} {
		write(filepath.Join(poison, name), "#!/bin/sh\nexit 98\n")
	}
	t.Setenv("PATH", poison)
	t.Setenv("CHAT_PI_BINARY", launcher)
	t.Setenv("WEBCHAT_UPDATE_TEST_ARGV", argvPath)
	s, _, _ := newChatCreateTestServer(t)
	s.cfg = &config.Config{}
	s.ctx = t.Context()
	// Configuration is captured when the server is created, just like startup.
	t.Setenv("CHAT_PI_BINARY", filepath.Join(poison, "omo"))
	server := httptest.NewServer(s.Handler())
	defer server.Close()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Jar: jar, Timeout: 10 * time.Second}
	post := func(path, body string) (int, []byte) {
		t.Helper()
		response, err := client.Post(server.URL+path, "application/json", strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		data, err := io.ReadAll(response.Body)
		if err != nil {
			t.Fatal(err)
		}
		return response.StatusCode, data
	}
	if status, body := post("/api/system/update", "{}"); status != http.StatusUnauthorized {
		t.Fatalf("unauthenticated: %d %s", status, body)
	}
	if _, err := os.Stat(argvPath); !os.IsNotExist(err) {
		t.Fatalf("unauthenticated request ran installer: %v", err)
	}
	if status, body := post("/api/login", `{"password":"pw"}`); status != http.StatusOK {
		t.Fatalf("login: %d %s", status, body)
	}
	status, body := post("/api/system/update", "{}")
	var result struct {
		Code  string `json:"code"`
		Error string `json:"error"`
	}
	if status != http.StatusConflict || json.Unmarshal(body, &result) != nil ||
		result.Code != "update_via_webchat_release" || result.Error == "" {
		t.Fatalf("update: %d %s", status, body)
	}
	if _, err := os.Stat(argvPath); !os.IsNotExist(err) {
		t.Fatalf("refused update ran package manager: %v", err)
	}
	response, err := client.Get(server.URL + "/api/auth/check")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("refused update invalidated auth session: %d", response.StatusCode)
	}
}
