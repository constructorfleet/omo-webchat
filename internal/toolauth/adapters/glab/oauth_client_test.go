package glab

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

func TestRefuseInternalAddress(t *testing.T) {
	cases := map[string]bool{
		"127.0.0.1:443":          false,
		"[::1]:443":              false,
		"[::ffff:127.0.0.1]:443": false,
		"169.254.169.254:80":     false,
		"[fe80::1]:443":          false,
		"0.0.0.0:443":            false,
		"224.0.0.1:443":          false,
		"10.0.0.5:443":           true,
		"192.168.1.10:443":       true,
		"[fd00::5]:443":          true,
		"203.0.113.7:443":        true,
	}
	for address, allowed := range cases {
		err := refuseInternalAddress("tcp", address, nil)
		if allowed && err != nil {
			t.Errorf("%s refused: %v", address, err)
		}
		if !allowed && !errors.Is(err, toolauth.ErrInvalid) {
			t.Errorf("%s error = %v, want refused", address, err)
		}
	}
}

func TestAdapterRefusesALoopbackGitLabHost(t *testing.T) {
	var hits atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		hits.Add(1)
	}))
	defer server.Close()

	adapter := New(t.Context(), &fakeController{})
	_, err := adapter.Begin(t.Context(), toolauth.Subject{UserID: "alice"}, "device", deviceFields(server.URL))
	if !errors.Is(err, toolauth.ErrInvalid) || hits.Load() != 0 {
		t.Fatalf("begin against loopback = %v with %d requests; want refused before connecting", err, hits.Load())
	}
}

func TestOAuthClientDoesNotFollowRedirects(t *testing.T) {
	var followed atomic.Int32
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.URL.Path == "/elsewhere" {
			followed.Add(1)
			return
		}
		http.Redirect(writer, request, "/elsewhere", http.StatusFound)
	}))
	defer server.Close()

	adapter := New(t.Context(), &fakeController{})
	adapter.client.Transport = server.Client().Transport
	_, err := adapter.Begin(t.Context(), toolauth.Subject{UserID: "alice"}, "device", deviceFields(server.URL))
	if err == nil || followed.Load() != 0 {
		t.Fatalf("begin against a redirect = %v, redirect followed %d times; want an error and no follow", err, followed.Load())
	}
}

func deviceFields(host string) toolauth.Fields {
	return toolauth.Fields{
		"host":     toolauth.NewValue(host, false),
		"clientId": toolauth.NewValue("client-private", true),
		"scope":    toolauth.NewValue("api", false),
	}
}
