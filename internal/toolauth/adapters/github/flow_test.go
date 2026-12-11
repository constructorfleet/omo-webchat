package github

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

type fakeGitHubController struct {
	mu       sync.Mutex
	session  accounts.GitHubLoginSession
	polls    []accounts.GitHubLoginState
	token    string
	canceled bool
}

func (controller *fakeGitHubController) ToolAuthStatus(
	context.Context, string, accounts.ToolAuthID,
) (accounts.ToolAuth, error) {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	method := ""
	if controller.token != "" {
		method = "token"
	}
	if method == "" && len(controller.polls) == 0 && !controller.canceled {
		method = "device"
	}
	return accounts.ToolAuth{
		Tool: accounts.ToolAuthGitHub, Configured: method != "", Method: method,
	}, nil
}

func (controller *fakeGitHubController) SetToolAuth(
	_ context.Context, _ string, _ accounts.ToolAuthID, token string,
) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	controller.token = token
	return nil
}

func (controller *fakeGitHubController) DeleteToolAuth(
	context.Context, string, accounts.ToolAuthID,
) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	controller.token = ""
	controller.canceled = true
	return nil
}

func (controller *fakeGitHubController) BeginGitHubLogin(
	context.Context, string,
) (accounts.GitHubLoginSession, error) {
	return controller.session, nil
}

func (controller *fakeGitHubController) PollGitHubLogin(
	context.Context, string, string,
) (accounts.GitHubLoginState, error) {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	if len(controller.polls) == 0 {
		return accounts.GitHubLoginState{}, nil
	}
	state := controller.polls[0]
	controller.polls = controller.polls[1:]
	return state, nil
}

func (controller *fakeGitHubController) CancelGitHubLogin(context.Context, string, string) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	controller.canceled = true
	return nil
}

func TestNativeDeviceFlowShowsOnlyTheVerificationDetails(t *testing.T) {
	controller := &fakeGitHubController{
		session: accounts.GitHubLoginSession{
			SessionID: "0123456789abcdef0123456789abcdef",
			URL:       "https://github.com/login/device?user_code=ABCD-1234",
			UserCode:  "ABCD-1234",
		},
		polls: []accounts.GitHubLoginState{{}, {Done: true, Authenticated: true}},
	}
	adapter := New(context.Background(), controller)
	adapter.after = func(time.Duration) <-chan time.Time { return time.After(time.Millisecond) }
	flow, err := adapter.Begin(context.Background(), toolauth.Subject{UserID: "user-a"}, "device", nil)
	if err != nil {
		t.Fatal(err)
	}
	step := flow.Step()
	if step.Kind != toolauth.StepDevice || step.URL != controller.session.URL ||
		step.UserCode != controller.session.UserCode || step.PollAfterMs != 1000 {
		t.Fatalf("device step = %+v", step)
	}
	encoded, err := json.Marshal(step)
	if err != nil {
		t.Fatal(err)
	}
	encodedStep := string(encoded)
	if encodedStep == "" || strings.Contains(encodedStep, "access_token") ||
		strings.Contains(encodedStep, "refresh_token") || strings.Contains(encodedStep, "github_pat_") {
		t.Fatalf("device step exposed credential material: %s", encoded)
	}
	select {
	case <-flow.Done():
	case <-time.After(time.Second):
		t.Fatal("native GitHub login did not finish")
	}
	if got := flow.Step().Kind; got != toolauth.StepDone {
		t.Fatalf("finished flow kind = %q", got)
	}
	state, err := adapter.Status(context.Background(), toolauth.Subject{UserID: "user-a"})
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Identities) != 1 || state.Identities[0].Method != "device" {
		t.Fatalf("native GitHub status = %+v", state)
	}
}

func TestNativeDeviceFlowCancelStopsPolling(t *testing.T) {
	controller := &fakeGitHubController{
		session: accounts.GitHubLoginSession{
			SessionID: "0123456789abcdef0123456789abcdef",
			URL:       "https://github.com/login/device",
			UserCode:  "ABCD-1234",
		},
	}
	adapter := New(context.Background(), controller)
	adapter.after = func(time.Duration) <-chan time.Time { return nil }
	flow, err := adapter.Begin(context.Background(), toolauth.Subject{UserID: "user-a"}, "device", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := flow.Cancel(context.Background()); err != nil {
		t.Fatal(err)
	}
	select {
	case <-flow.Done():
	case <-time.After(time.Second):
		t.Fatal("cancel did not stop the native login flow")
	}
	if flow.Step().Error != "cancelled" {
		t.Fatalf("cancelled flow = %+v", flow.Step())
	}
	controller.mu.Lock()
	defer controller.mu.Unlock()
	if !controller.canceled {
		t.Fatal("native GitHub login session was not cancelled")
	}
}

func TestNativeDeviceFlowExpiryCancelsSupervisorSession(t *testing.T) {
	controller := &fakeGitHubController{
		session: accounts.GitHubLoginSession{
			SessionID: "0123456789abcdef0123456789abcdef",
			URL:       "https://github.com/login/device",
			UserCode:  "ABCD-1234",
		},
	}
	adapter := New(context.Background(), controller)
	adapter.after = func(time.Duration) <-chan time.Time { return nil }
	now := time.Now()
	registry, err := toolauth.NewRegistry(adapter)
	if err != nil {
		t.Fatal(err)
	}
	service, err := toolauth.NewService(registry, func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	id, _, err := service.Begin(
		context.Background(), toolauth.Subject{UserID: "user-a"}, "github", "device",
		map[string]string{},
	)
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(16 * time.Minute)
	if _, err := service.FlowStep(
		toolauth.Subject{UserID: "user-a"}, "github", id,
	); err != toolauth.ErrFlowExpired {
		t.Fatalf("expired flow error = %v, want flow expired", err)
	}
	controller.mu.Lock()
	defer controller.mu.Unlock()
	if !controller.canceled {
		t.Fatal("expired flow did not cancel the native login session")
	}
}
