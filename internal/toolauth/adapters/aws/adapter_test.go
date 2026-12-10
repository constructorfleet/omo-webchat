package aws

import (
	"context"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

func TestAdapterStoresAndRemovesAPIProfile(t *testing.T) {
	controller := &fakeController{}
	adapter := New(controller, true)
	subject := toolauth.Subject{UserID: "alice"}
	state, err := adapter.Submit(t.Context(), subject, "api-credentials", toolauth.Fields{
		"profile":         toolauth.NewValue("release", false),
		"accessKeyId":     toolauth.NewValue("AKIAEXAMPLE", true),
		"secretAccessKey": toolauth.NewValue("secret-example", true),
		"sessionToken":    toolauth.NewValue("session-example", true),
		"region":          toolauth.NewValue("us-east-1", false),
	})
	if err != nil {
		t.Fatal(err)
	}
	if controller.profile != "release" || controller.accessKeyID != "AKIAEXAMPLE" ||
		controller.secretAccessKey != "secret-example" || controller.sessionToken != "session-example" {
		t.Fatalf("controller received unexpected credentials: %+v", controller)
	}
	if len(state.Identities) != 1 || state.Identities[0].Key != "release" ||
		state.Identities[0].Attributes["region"] != "us-east-1" {
		t.Fatalf("state = %+v", state)
	}
	state, err = adapter.Remove(t.Context(), subject, "release")
	if err != nil {
		t.Fatal(err)
	}
	if len(state.Identities) != 0 || !controller.deleted {
		t.Fatalf("removed state = %+v deleted=%v", state, controller.deleted)
	}
}

type fakeController struct {
	profile, accessKeyID, secretAccessKey, sessionToken, region string
	deleted                                                     bool
}

func (controller *fakeController) AWSAuthStatus(
	context.Context,
	string,
) (accounts.AWSAuth, error) {
	return accounts.AWSAuth{
		Method: "api-credentials", Profile: controller.profile, Region: controller.region,
		Configured: controller.profile != "" && !controller.deleted,
	}, nil
}

func (controller *fakeController) SetAWSAPIAuth(
	_ context.Context,
	_ string,
	input accounts.AWSAPIAuthInput,
) error {
	controller.profile = input.Profile
	controller.accessKeyID = input.AccessKeyID
	controller.secretAccessKey = input.SecretAccessKey
	controller.sessionToken = input.SessionToken
	controller.region = input.Region
	controller.deleted = false
	return nil
}

func (controller *fakeController) DeleteAWSAuth(context.Context, string) error {
	controller.deleted = true
	return nil
}
