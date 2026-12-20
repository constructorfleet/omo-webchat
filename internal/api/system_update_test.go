package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

type systemUpdateTestSupervisor struct {
	*privhelper.Fake
	update func(context.Context) error
}

func (s *systemUpdateTestSupervisor) UpdateInstallation(ctx context.Context) error {
	return s.update(ctx)
}

func configureSystemUpdateSupervisor(
	t *testing.T,
	s *Server,
	update func(context.Context) error,
) {
	t.Helper()
	s.cfg = &config.Config{MultiUser: true}
	fake := privhelper.NewFake()
	if err := fake.SetResult(privproto.OpInstallationVersion, struct {
		Version string `json:"version"`
	}{"5.4.1"}); err != nil {
		t.Fatal(err)
	}
	s.supervisor = &systemUpdateTestSupervisor{Fake: fake, update: update}
}

func systemUpdateRequest(t *testing.T, s *Server, ctx context.Context, body string, authenticated bool) *http.Request {
	t.Helper()
	r := httptest.NewRequest(http.MethodPost, "/api/system/update", strings.NewReader(body)).WithContext(ctx)
	r.Header.Set("Content-Type", "application/json")
	if authenticated {
		token, err := s.sessions.Create(t.Context(), "local")
		if err != nil {
			t.Fatal(err)
		}
		r.AddCookie(&http.Cookie{Name: auth.CookieName, Value: token})
	}
	return r
}

func assertSystemUpdateError(t *testing.T, w *httptest.ResponseRecorder, status int) string {
	t.Helper()
	var body struct {
		Error string `json:"error"`
	}
	if w.Code != status || json.Unmarshal(w.Body.Bytes(), &body) != nil || body.Error == "" {
		t.Fatalf("response = %d %s, want %d JSON error", w.Code, w.Body.String(), status)
	}
	return body.Error
}

func assertSystemUpdateUnsupported(t *testing.T, w *httptest.ResponseRecorder) {
	t.Helper()
	var body struct {
		Code  string `json:"code"`
		Error string `json:"error"`
	}
	if w.Code != http.StatusConflict || json.Unmarshal(w.Body.Bytes(), &body) != nil ||
		body.Code != string(systemUpdateUnsupported) || body.Error == "" {
		t.Fatalf("unsupported update = %d %s", w.Code, w.Body.String())
	}
}

func TestSystemUpdateAuthenticationAndContract(t *testing.T) {
	s, _, _ := newChatCreateTestServer(t)
	calls := 0
	configureSystemUpdateSupervisor(t, s, func(ctx context.Context) error {
		calls++
		if _, ok := ctx.Deadline(); !ok {
			t.Error("installation context is not bounded")
		}
		return nil
	})
	handler := s.Handler()
	for _, authenticated := range []bool{false, true} {
		r := systemUpdateRequest(t, s, t.Context(), "{}", authenticated)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if !authenticated {
			assertSystemUpdateError(t, w, http.StatusUnauthorized)
			if calls != 0 {
				t.Fatal("unauthenticated update executed")
			}
			continue
		}
		if runtime.GOOS == "windows" {
			assertSystemUpdateUnsupported(t, w)
			if calls != 0 {
				t.Fatal("unsupported platform invoked installer")
			}
			continue
		}
		var result struct {
			RestartRequired bool   `json:"restartRequired"`
			Version         string `json:"version"`
		}
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil || !result.RestartRequired {
			t.Fatalf("success response = %d %s", w.Code, w.Body.String())
		}
	}
	wantCalls := 1
	if runtime.GOOS == "windows" {
		wantCalls = 0
	}
	if calls != wantCalls {
		t.Fatalf("updates = %d, want %d", calls, wantCalls)
	}
}

func TestSystemUpdateRejectsRequestCommands(t *testing.T) {
	s, _, _ := newChatCreateTestServer(t)
	configureSystemUpdateSupervisor(t, s, func(context.Context) error {
		t.Fatal("invalid request started installer")
		return nil
	})
	handler := s.Handler()
	for _, body := range []string{`{"command":"npm","args":["anything"]}`, `{"version":"latest"}`, `[]`, `null`, `{} {}`, ``, strings.Repeat("x", 2048)} {
		r := systemUpdateRequest(t, s, t.Context(), body, true)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		assertSystemUpdateError(t, w, http.StatusBadRequest)
	}
	r := systemUpdateRequest(t, s, t.Context(), "{}", true)
	r.Method = http.MethodGet
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET status = %d", w.Code)
	}
}

func awaitSystemUpdate(t *testing.T, done <-chan *httptest.ResponseRecorder) *httptest.ResponseRecorder {
	t.Helper()
	select {
	case w := <-done:
		return w
	case <-time.After(10 * time.Second):
		t.Fatal("update handler did not finish")
		return nil
	}
}

func TestSystemUpdateDisconnectAndConcurrentRequests(t *testing.T) {
	s, _, _ := newChatCreateTestServer(t)
	s.ctx = t.Context()
	started := make(chan context.Context, 1)
	release := make(chan struct{})
	var calls atomic.Int32
	configureSystemUpdateSupervisor(t, s, func(ctx context.Context) error {
		if calls.Add(1) != 1 {
			return nil
		}
		started <- ctx
		select {
		case <-release:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	})
	handler := s.Handler()
	if runtime.GOOS == "windows" {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, systemUpdateRequest(t, s, t.Context(), "{}", true))
		assertSystemUpdateUnsupported(t, response)
		if calls.Load() != 0 {
			t.Fatal("unsupported platform invoked installer")
		}
		return
	}
	requestCtx, disconnect := context.WithCancel(t.Context())
	defer disconnect()
	first := systemUpdateRequest(t, s, requestCtx, "{}", true)
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { w := httptest.NewRecorder(); handler.ServeHTTP(w, first); done <- w }()
	var installationCtx context.Context
	select {
	case installationCtx = <-started:
	case <-time.After(10 * time.Second):
		t.Fatal("update did not start")
	}
	disconnect()
	if installationCtx.Err() != nil {
		t.Fatalf("browser disconnect canceled installation: %v", installationCtx.Err())
	}
	second := httptest.NewRecorder()
	handler.ServeHTTP(second, systemUpdateRequest(t, s, t.Context(), "{}", true))
	assertSystemUpdateError(t, second, http.StatusConflict)
	if calls.Load() != 1 {
		t.Fatal("concurrent installer started")
	}
	close(release)
	if w := awaitSystemUpdate(t, done); w.Code != http.StatusOK {
		t.Fatalf("disconnected result = %d %s", w.Code, w.Body.String())
	}
	third := httptest.NewRecorder()
	handler.ServeHTTP(third, systemUpdateRequest(t, s, t.Context(), "{}", true))
	if third.Code != http.StatusOK || calls.Load() != 2 {
		t.Fatalf("mutex not released: %d calls=%d", third.Code, calls.Load())
	}
}

func TestSystemUpdateErrorsReleaseMutex(t *testing.T) {
	for _, tc := range []struct {
		name   string
		err    error
		status int
	}{
		{"installation", errors.New("EUPDATE fixture failure"), http.StatusInternalServerError},
		{"timeout", context.DeadlineExceeded, http.StatusGatewayTimeout},
		{"shutdown", context.Canceled, http.StatusServiceUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, _, _ := newChatCreateTestServer(t)
			calls := 0
			configureSystemUpdateSupervisor(t, s, func(context.Context) error {
				calls++
				if calls == 1 {
					return tc.err
				}
				return nil
			})
			handler := s.Handler()
			if runtime.GOOS == "windows" {
				response := httptest.NewRecorder()
				handler.ServeHTTP(response, systemUpdateRequest(t, s, t.Context(), "{}", true))
				assertSystemUpdateUnsupported(t, response)
				if calls != 0 {
					t.Fatal("unsupported platform invoked installer")
				}
				return
			}
			first := httptest.NewRecorder()
			handler.ServeHTTP(first, systemUpdateRequest(t, s, t.Context(), "{}", true))
			message := assertSystemUpdateError(t, first, tc.status)
			if !strings.Contains(message, tc.err.Error()) {
				t.Fatalf("lost installer error: %q", message)
			}
			second := httptest.NewRecorder()
			handler.ServeHTTP(second, systemUpdateRequest(t, s, t.Context(), "{}", true))
			if second.Code != http.StatusOK || calls != 2 {
				t.Fatalf("mutex not released: %d calls=%d", second.Code, calls)
			}
		})
	}
}

func TestSystemUpdateServerCancellation(t *testing.T) {
	s, _, _ := newChatCreateTestServer(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	s.ctx = ctx
	started := make(chan struct{})
	configureSystemUpdateSupervisor(t, s, func(ctx context.Context) error {
		close(started)
		<-ctx.Done()
		return ctx.Err()
	})
	handler := s.Handler()
	if runtime.GOOS == "windows" {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, systemUpdateRequest(t, s, t.Context(), "{}", true))
		assertSystemUpdateUnsupported(t, response)
		if !s.updateMu.TryLock() {
			t.Fatal("unsupported platform left the update mutex locked")
		}
		s.updateMu.Unlock()
		return
	}
	request := systemUpdateRequest(t, s, t.Context(), "{}", true)
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() { w := httptest.NewRecorder(); handler.ServeHTTP(w, request); done <- w }()
	select {
	case <-started:
	case <-time.After(10 * time.Second):
		t.Fatal("installation did not start")
	}
	cancel()
	assertSystemUpdateError(t, awaitSystemUpdate(t, done), http.StatusServiceUnavailable)
	if !s.updateMu.TryLock() {
		t.Fatal("canceled installation kept mutex")
	}
	s.updateMu.Unlock()
}
