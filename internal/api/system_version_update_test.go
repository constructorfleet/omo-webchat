package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestSystemVersionAndUpdateMultiUserUseSupervisor(t *testing.T) {
	s, _, _ := newChatCreateTestServer(t)
	s.cfg = &config.Config{MultiUser: true}
	s.managedByImage = true
	fake := privhelper.NewFake()
	s.supervisor = fake
	if err := fake.SetResult(privproto.OpInstallationVersion, struct {
		Version string `json:"version"`
	}{"5.4.1"}); err != nil {
		t.Fatal(err)
	}
	s.installedVersion = func(context.Context) (string, error) { t.Fatal("read unprivileged installation"); return "", nil }
	h := s.Handler()
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		body := ""
		if method == http.MethodPost {
			body = "{}"
		}
		r := httptest.NewRequest(method, "/api/system/version", nil)
		if method == http.MethodPost {
			r = httptest.NewRequest(method, "/api/system/update", strings.NewReader(body))
		}
		r.AddCookie(adminCookie(t, s))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if method == http.MethodGet {
			var result struct {
				Version        string `json:"version"`
				CanUpdate      bool   `json:"canUpdate"`
				ManagedByImage bool   `json:"managedByImage"`
			}
			wantCanUpdate := runtime.GOOS != "windows"
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Version != "5.4.1" ||
				result.CanUpdate != wantCanUpdate || !result.ManagedByImage {
				t.Fatalf("version response %d %s", w.Code, w.Body.String())
			}
		} else {
			var result struct {
				RestartRequired bool   `json:"restartRequired"`
				Version         string `json:"version"`
			}
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || !result.RestartRequired || result.Version != "5.4.1" {
				t.Fatalf("update response %d %s", w.Code, w.Body.String())
			}
		}
	}
	calls := fake.Calls()
	if len(calls) != 3 || calls[0].Op != privproto.OpInstallationVersion || calls[1].Op != privproto.OpUpdateInstallation || calls[2].Op != privproto.OpInstallationVersion {
		t.Fatalf("supervisor calls = %+v", calls)
	}
}

func TestSystemVersionReportsSingleUserImageManagement(t *testing.T) {
	s, _, _ := newChatCreateTestServer(t)
	s.managedByImage = true
	s.installedVersion = func(context.Context) (string, error) { return "5.4.1", nil }
	r := httptest.NewRequest(http.MethodGet, "/api/system/version", nil)
	r.AddCookie(adminCookie(t, s))
	w := httptest.NewRecorder()

	s.Handler().ServeHTTP(w, r)

	var result struct {
		ManagedByImage bool `json:"managedByImage"`
	}
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil || !result.ManagedByImage {
		t.Fatalf("version response %d %s", w.Code, w.Body.String())
	}
}

func adminCookie(t *testing.T, s *Server) *http.Cookie {
	t.Helper()
	token, err := s.sessions.Create(t.Context(), "local")
	if err != nil {
		t.Fatal(err)
	}
	return &http.Cookie{Name: auth.CookieName, Value: token}
}
