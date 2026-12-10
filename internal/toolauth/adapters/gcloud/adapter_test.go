package gcloud

import (
	"context"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

func TestAdapterStoresAndRemovesServiceAccount(t *testing.T) {
	controller := &fakeController{}
	adapter := New(controller, true)
	subject := toolauth.Subject{UserID: "alice"}
	state, err := adapter.Submit(t.Context(), subject, "service-account", toolauth.Fields{
		"project":        toolauth.NewValue("managed-project", false),
		"credentialJson": toolauth.NewValue(`{"type":"service_account"}`, true),
	})
	if err != nil {
		t.Fatal(err)
	}
	if controller.input.Project != "managed-project" ||
		controller.input.CredentialJSON != `{"type":"service_account"}` {
		t.Fatalf("service account input = %+v", controller.input)
	}
	if len(state.Identities) != 1 ||
		state.Identities[0].Key != "agent@managed-project.iam.gserviceaccount.com" ||
		state.Identities[0].Attributes["project"] != "managed-project" {
		t.Fatalf("state = %+v", state)
	}
	state, err = adapter.Remove(
		t.Context(), subject, "agent@managed-project.iam.gserviceaccount.com",
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Identities) != 0 || !controller.deleted {
		t.Fatalf("removed state = %+v deleted=%v", state, controller.deleted)
	}
}

func TestAdapterBeginsWorkforcePromptAndCompletesCode(t *testing.T) {
	controller := &fakeController{}
	adapter := New(controller, true)
	adapter.now = func() time.Time {
		return time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	}
	flow, err := adapter.Begin(
		t.Context(), toolauth.Subject{UserID: "alice"}, "workforce", toolauth.Fields{
			"project":       toolauth.NewValue("managed-project", false),
			"workforcePool": toolauth.NewValue("employees", false),
			"provider":      toolauth.NewValue("company-oidc", false),
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	step := flow.Step()
	if step.Kind != toolauth.StepPrompt ||
		step.URL != "https://accounts.google.com/o/oauth2/auth?state=test" ||
		len(step.Fields) != 1 || step.Fields[0].Name != "code" ||
		step.Fields[0].Kind != toolauth.FieldSecret {
		t.Fatalf("workforce prompt = %+v", step)
	}
	if controller.loginInput.Method != accounts.GCloudLoginWorkforce ||
		controller.loginInput.WorkforcePool != "employees" ||
		controller.loginInput.Provider != "company-oidc" {
		t.Fatalf("workforce input = %+v", controller.loginInput)
	}
	if err := flow.Resume(t.Context(), toolauth.Fields{
		"code": toolauth.NewValue("4/0AX4XfWh-code", true),
	}); err != nil {
		t.Fatal(err)
	}
	if step = flow.Step(); step.Kind != toolauth.StepDone {
		t.Fatalf("completed step = %+v", step)
	}
	select {
	case <-flow.Done():
	default:
		t.Fatal("completed flow did not close done")
	}
	if controller.resumeInput.Code != "4/0AX4XfWh-code" ||
		controller.resumeInput.Method != accounts.GCloudLoginWorkforce {
		t.Fatalf("resume input = %+v", controller.resumeInput)
	}
}

func TestAdapterCancelsOAuthPrompt(t *testing.T) {
	controller := &fakeController{}
	adapter := New(controller, true)
	flow, err := adapter.Begin(
		t.Context(), toolauth.Subject{UserID: "alice"}, "oauth", toolauth.Fields{
			"project": toolauth.NewValue("managed-project", false),
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	if err := flow.Cancel(t.Context()); err != nil {
		t.Fatal(err)
	}
	if controller.cancelled != "0123456789abcdef0123456789abcdef" {
		t.Fatalf("cancelled session = %q", controller.cancelled)
	}
	if step := flow.Step(); step.Kind != toolauth.StepFailed || step.Error != "cancelled" {
		t.Fatalf("cancelled step = %+v", step)
	}
}

type fakeController struct {
	input       accounts.GCloudServiceAccountInput
	loginInput  accounts.GCloudLoginInput
	resumeInput accounts.GCloudLoginResumeInput
	cancelled   string
	deleted     bool
}

func (controller *fakeController) GCloudAuthStatus(
	context.Context,
	string,
) (accounts.GCloudAuth, error) {
	return accounts.GCloudAuth{
		Method:     "service-account",
		Identity:   "agent@managed-project.iam.gserviceaccount.com",
		Project:    controller.input.Project,
		Configured: controller.input.Project != "" && !controller.deleted,
	}, nil
}

func (controller *fakeController) SetGCloudServiceAccountAuth(
	_ context.Context,
	_ string,
	input accounts.GCloudServiceAccountInput,
) error {
	controller.input = input
	controller.deleted = false
	return nil
}

func (controller *fakeController) BeginGCloudLogin(
	_ context.Context,
	_ string,
	input accounts.GCloudLoginInput,
) (accounts.GCloudLoginSession, error) {
	controller.loginInput = input
	return accounts.GCloudLoginSession{
		SessionID: "0123456789abcdef0123456789abcdef",
		URL:       "https://accounts.google.com/o/oauth2/auth?state=test",
	}, nil
}

func (controller *fakeController) ResumeGCloudLogin(
	_ context.Context,
	_ string,
	input accounts.GCloudLoginResumeInput,
) (accounts.GCloudAuth, error) {
	controller.resumeInput = input
	return accounts.GCloudAuth{
		Method: string(input.Method), Identity: "alice@example.com",
		Project: input.Project, Configured: true,
	}, nil
}

func (controller *fakeController) CancelGCloudLogin(
	_ context.Context,
	_ string,
	sessionID string,
) error {
	controller.cancelled = sessionID
	return nil
}

func (controller *fakeController) DeleteGCloudAuth(context.Context, string) error {
	controller.deleted = true
	return nil
}
