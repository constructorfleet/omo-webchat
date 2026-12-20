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
	s.managedByImage = false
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
				UpdatePolicy   string `json:"updatePolicy"`
			}
			wantCanUpdate := runtime.GOOS != "windows"
			wantPolicy := "supervisor"
			if runtime.GOOS == "windows" {
				wantPolicy = "unsupported"
			}
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Version != "5.4.1" ||
				result.CanUpdate != wantCanUpdate || result.ManagedByImage || result.UpdatePolicy != wantPolicy {
				t.Fatalf("version response %d %s", w.Code, w.Body.String())
			}
		} else {
			if runtime.GOOS == "windows" {
				assertSystemUpdateUnsupported(t, w)
				continue
			}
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
	if runtime.GOOS == "windows" {
		if len(calls) != 1 || calls[0].Op != privproto.OpInstallationVersion {
			t.Fatalf("unsupported Windows update called supervisor: %+v", calls)
		}
		return
	}
	if len(calls) != 3 || calls[0].Op != privproto.OpInstallationVersion || calls[1].Op != privproto.OpUpdateInstallation || calls[2].Op != privproto.OpInstallationVersion {
		t.Fatalf("supervisor calls = %+v", calls)
	}
}

func TestSystemUpdateImageManagedRefusesBeforeSupervisorUpdate(t *testing.T) {
	s, _, _ := newChatCreateTestServer(t)
	s.cfg = &config.Config{MultiUser: true}
	s.managedByImage = true
	fake := privhelper.NewFake()
	if err := fake.SetResult(privproto.OpInstallationVersion, struct {
		Version string `json:"version"`
	}{"5.4.1"}); err != nil {
		t.Fatal(err)
	}
	if err := fake.SetResult(privproto.OpUpdateInstallation, struct{}{}); err != nil {
		t.Fatal(err)
	}
	s.supervisor = fake
	handler := s.Handler()

	versionRequest := httptest.NewRequest(http.MethodGet, "/api/system/version", nil)
	versionRequest.AddCookie(adminCookie(t, s))
	versionResponse := httptest.NewRecorder()
	handler.ServeHTTP(versionResponse, versionRequest)
	var versionResult struct {
		CanUpdate    bool   `json:"canUpdate"`
		UpdatePolicy string `json:"updatePolicy"`
	}
	if versionResponse.Code != http.StatusOK || json.Unmarshal(versionResponse.Body.Bytes(), &versionResult) != nil ||
		versionResult.CanUpdate || versionResult.UpdatePolicy != "update_via_image" {
		t.Fatalf("version response = %d %s", versionResponse.Code, versionResponse.Body.String())
	}

	updateResponse := httptest.NewRecorder()
	handler.ServeHTTP(updateResponse, systemUpdateRequest(t, s, t.Context(), "{}", true))
	var updateResult struct {
		Code  string `json:"code"`
		Error string `json:"error"`
	}
	if updateResponse.Code != http.StatusConflict ||
		json.Unmarshal(updateResponse.Body.Bytes(), &updateResult) != nil ||
		updateResult.Code != "update_via_image" || updateResult.Error == "" {
		t.Fatalf("update response = %d %s", updateResponse.Code, updateResponse.Body.String())
	}
	calls := fake.Calls()
	if len(calls) != 1 || calls[0].Op != privproto.OpInstallationVersion {
		t.Fatalf("image-managed update called supervisor: %+v", calls)
	}
}

func TestSystemUpdateSingleUserRequiresWebchatRelease(t *testing.T) {
	s, _, _ := newChatCreateTestServer(t)
	s.cfg = &config.Config{MultiUser: false}
	s.installedVersion = func(context.Context) (string, error) { return "5.4.1", nil }
	handler := s.Handler()

	versionRequest := httptest.NewRequest(http.MethodGet, "/api/system/version", nil)
	versionRequest.AddCookie(adminCookie(t, s))
	versionResponse := httptest.NewRecorder()
	handler.ServeHTTP(versionResponse, versionRequest)
	var versionResult struct {
		CanUpdate    bool   `json:"canUpdate"`
		UpdatePolicy string `json:"updatePolicy"`
	}
	if versionResponse.Code != http.StatusOK || json.Unmarshal(versionResponse.Body.Bytes(), &versionResult) != nil ||
		versionResult.CanUpdate || versionResult.UpdatePolicy != "update_via_webchat_release" {
		t.Fatalf("version response = %d %s", versionResponse.Code, versionResponse.Body.String())
	}

	updateResponse := httptest.NewRecorder()
	handler.ServeHTTP(updateResponse, systemUpdateRequest(t, s, t.Context(), "{}", true))
	var updateResult struct {
		Code  string `json:"code"`
		Error string `json:"error"`
	}
	if updateResponse.Code != http.StatusConflict ||
		json.Unmarshal(updateResponse.Body.Bytes(), &updateResult) != nil ||
		updateResult.Code != "update_via_webchat_release" || updateResult.Error == "" {
		t.Fatalf("update response = %d %s", updateResponse.Code, updateResponse.Body.String())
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
		ManagedByImage bool   `json:"managedByImage"`
		CanUpdate      bool   `json:"canUpdate"`
		UpdatePolicy   string `json:"updatePolicy"`
	}
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil ||
		!result.ManagedByImage || result.CanUpdate || result.UpdatePolicy != "update_via_image" {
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
