package glab

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

func TestAdapterSubmitsAndRemovesManagedToken(t *testing.T) {
	controller := &fakeController{}
	adapter := New(t.Context(), controller)
	subject := toolauth.Subject{UserID: "alice"}
	state, err := adapter.Submit(context.Background(), subject, "token", toolauth.Fields{
		"host":  toolauth.NewValue("https://gitlab.example.com", false),
		"token": toolauth.NewValue("glpat-private", true),
	})
	if err != nil {
		t.Fatal(err)
	}
	if controller.host != "gitlab.example.com" || controller.token != "glpat-private" {
		t.Fatalf("controller received host %q token %q", controller.host, controller.token)
	}
	if len(state.Identities) != 1 || state.Identities[0].Key != "gitlab.example.com" {
		t.Fatalf("state = %+v", state)
	}
	state, err = adapter.Remove(context.Background(), subject, "gitlab.example.com")
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Identities) != 0 || !controller.deleted {
		t.Fatalf("removed state = %+v deleted=%v", state, controller.deleted)
	}
}

func TestAdapterCompletesDeviceAuthorization(t *testing.T) {
	timer := make(chan time.Time, 1)
	firstPoll := make(chan struct{})
	var tokenPolls int
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if err := request.ParseForm(); err != nil {
			t.Errorf("parse form: %v", err)
			writer.WriteHeader(http.StatusBadRequest)
			return
		}
		switch request.URL.Path {
		case "/oauth/authorize_device":
			if request.Form.Get("client_id") != "client-private" || request.Form.Get("scope") != "api" {
				t.Errorf("device authorization form = %v", request.Form)
			}
			writeTestJSON(t, writer, deviceAuthorization{
				DeviceCode: "device-secret", UserCode: "ABCD-1234",
				VerificationURI: serverURL(request) + "/oauth/device",
				ExpiresIn:       300, Interval: 5,
			})
		case "/oauth/token":
			if request.Form.Get("grant_type") != deviceGrant ||
				request.Form.Get("device_code") != "device-secret" ||
				request.Form.Get("client_id") != "client-private" {
				t.Errorf("token form = %v", request.Form)
			}
			tokenPolls++
			if tokenPolls == 1 {
				close(firstPoll)
				writer.WriteHeader(http.StatusBadRequest)
				writeTestJSON(t, writer, tokenResponse{Error: "authorization_pending"})
				return
			}
			writeTestJSON(t, writer, tokenResponse{AccessToken: "oauth-private"})
		default:
			writer.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	controller := &fakeController{}
	adapter := New(t.Context(), controller)
	adapter.client = server.Client()
	adapter.after = func(time.Duration) <-chan time.Time { return timer }
	flow, err := adapter.Begin(t.Context(), toolauth.Subject{UserID: "alice"}, "device", toolauth.Fields{
		"host":     toolauth.NewValue(server.URL, false),
		"clientId": toolauth.NewValue("client-private", true),
		"scope":    toolauth.NewValue("api", false),
	})
	if err != nil {
		t.Fatal(err)
	}
	step := flow.Step()
	if step.Kind != toolauth.StepDevice || step.UserCode != "ABCD-1234" {
		t.Fatalf("device step = %+v", step)
	}
	<-firstPoll
	timer <- time.Now()
	waitCtx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	select {
	case <-flow.Done():
	case <-waitCtx.Done():
		t.Fatal("device flow did not complete")
	}
	if step = flow.Step(); step.Kind != toolauth.StepDone {
		t.Fatalf("completed step = %+v", step)
	}
	if controller.token != "oauth-private" || controller.method != "device" {
		t.Fatalf("stored token %q using method %q", controller.token, controller.method)
	}
}

type fakeController struct {
	host, token string
	method      string
	deleted     bool
	mu          sync.Mutex
}

func (controller *fakeController) GlabAuthStatus(_ context.Context, _ string) (accounts.GlabAuth, error) {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	return accounts.GlabAuth{
		Host: controller.host, Method: controller.method,
		Configured: controller.host != "" && !controller.deleted,
	}, nil
}

func (controller *fakeController) SetGlabAuth(_ context.Context, _ string, host string, token string) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	parsed, _ := url.Parse(host)
	controller.host, controller.token, controller.method, controller.deleted = parsed.Host, token, "token", false
	return nil
}

func (controller *fakeController) SetGlabDeviceAuth(
	_ context.Context,
	_ string,
	host string,
	token string,
) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	parsed, _ := url.Parse(host)
	controller.host, controller.token, controller.method, controller.deleted = parsed.Host, token, "device", false
	return nil
}

func (controller *fakeController) DeleteGlabAuth(_ context.Context, _ string) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	controller.deleted = true
	return nil
}

func writeTestJSON(t *testing.T, writer http.ResponseWriter, value any) {
	t.Helper()
	writer.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(writer).Encode(value); err != nil {
		t.Errorf("encode response: %v", err)
	}
}

func serverURL(request *http.Request) string {
	return "https://" + request.Host
}
