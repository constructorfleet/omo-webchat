package glab

import (
	"context"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

func TestAdapterSubmitsAndRemovesManagedToken(t *testing.T) {
	controller := &fakeController{}
	adapter := New(controller)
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

type fakeController struct {
	host, token string
	deleted     bool
}

func (controller *fakeController) GlabAuthStatus(_ context.Context, _ string) (accounts.GlabAuth, error) {
	return accounts.GlabAuth{Host: controller.host, Configured: controller.host != "" && !controller.deleted}, nil
}

func (controller *fakeController) SetGlabAuth(_ context.Context, _ string, host string, token string) error {
	controller.host, controller.token, controller.deleted = "gitlab.example.com", token, false
	return nil
}

func (controller *fakeController) DeleteGlabAuth(_ context.Context, _ string) error {
	controller.deleted = true
	return nil
}
