//go:build runtimeqa && linux

package api

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/oidc/oidctest"
)

type runtimeUIDIdentityProvider struct {
	server    *http.Server
	discovery chan struct{}
	readyOnce sync.Once
}

func startRuntimeUIDIdentityProvider(t *testing.T) (*runtimeUIDIdentityProvider, string) {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	issuer := "http://" + listener.Addr().String()
	users := append([]oidctest.User(nil), oidcTestUsers...)
	users = append(users, oidctest.User{
		Subject: "charlie-sub", Email: "charlie@example.com", EmailVerified: true, Name: "Charlie",
	})
	idp, err := oidctest.New(oidctest.Config{
		Issuer: issuer, ClientID: oidcTestClientID, ClientSecret: oidcTestClientSecret, Users: users,
	})
	if err != nil {
		_ = listener.Close()
		t.Fatal(err)
	}
	provider := &runtimeUIDIdentityProvider{
		discovery: make(chan struct{}),
	}
	provider.server = &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/.well-known/openid-configuration" {
			provider.readyOnce.Do(func() { close(provider.discovery) })
		}
		idp.ServeHTTP(w, r)
	})}
	done := make(chan error, 1)
	go func() { done <- provider.server.Serve(listener) }()
	t.Cleanup(func() {
		_ = provider.server.Close()
		if err := <-done; err != nil && err != http.ErrServerClosed {
			t.Errorf("OIDC fixture shutdown: %v", err)
		}
	})
	return provider, issuer
}

func (provider *runtimeUIDIdentityProvider) waitReady(t *testing.T) {
	t.Helper()
	select {
	case <-provider.discovery:
	case <-time.After(15 * time.Second):
		t.Fatal("production server did not discover the guest OIDC provider")
	}
}

func runtimeUIDOIDCLogin(t *testing.T, base, loginHint, expectedUser string) *http.Client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{
		Jar: jar, Timeout: 30 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	response := runtimeUIDGet(t, client, base+"/api/auth/oidc/login")
	if response.Status != http.StatusFound {
		t.Fatalf("OIDC login = %d %s, want redirect", response.Status, response.Body)
	}
	authorizeURL, err := url.Parse(response.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	query := authorizeURL.Query()
	query.Set("login_hint", loginHint)
	authorizeURL.RawQuery = query.Encode()
	authorization := runtimeUIDGet(t, client, authorizeURL.String())
	if authorization.Status != http.StatusFound {
		t.Fatalf("OIDC authorization = %d %s, want callback redirect", authorization.Status, authorization.Body)
	}
	callbackURL, err := url.Parse(authorization.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	callback := runtimeUIDGet(t, client, callbackURL.String())
	if callback.Status != http.StatusOK {
		t.Fatalf("OIDC callback = %d %s, want 200", callback.Status, callback.Body)
	}
	check := runtimeUIDGet(t, client, base+"/api/auth/check")
	if check.Status != http.StatusOK {
		t.Fatalf("OIDC auth/check = %d %s, want 200", check.Status, check.Body)
	}
	var identity struct {
		UserID string `json:"userId"`
	}
	if err := json.Unmarshal([]byte(check.Body), &identity); err != nil {
		t.Fatal(err)
	}
	if identity.UserID != expectedUser {
		t.Fatalf("OIDC subject %q resolved to user %q, want %q", loginHint, identity.UserID, expectedUser)
	}
	return client
}

type runtimeUIDHTTPResult struct {
	Status int
	Header http.Header
	Body   string
}

func runtimeUIDGet(t *testing.T, client *http.Client, target string) runtimeUIDHTTPResult {
	t.Helper()
	response, err := client.Get(target)
	if err != nil {
		t.Fatal(err)
	}
	body, readErr := io.ReadAll(response.Body)
	closeErr := response.Body.Close()
	if readErr != nil || closeErr != nil {
		t.Fatal(readErr, closeErr)
	}
	return runtimeUIDHTTPResult{Status: response.StatusCode, Header: response.Header.Clone(), Body: string(body)}
}

func runtimeUIDPost(t *testing.T, client *http.Client, method, target, body string) runtimeUIDHTTPResult {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), method, target, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	raw, readErr := io.ReadAll(response.Body)
	closeErr := response.Body.Close()
	if readErr != nil || closeErr != nil {
		t.Fatal(readErr, closeErr)
	}
	return runtimeUIDHTTPResult{Status: response.StatusCode, Header: response.Header.Clone(), Body: string(raw)}
}
