package gcloud

import (
	"context"
	"testing"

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

type fakeController struct {
	input   accounts.GCloudServiceAccountInput
	deleted bool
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

func (controller *fakeController) DeleteGCloudAuth(context.Context, string) error {
	controller.deleted = true
	return nil
}
