package aws

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
)

func TestAdapterStoresAndRemovesAPIProfile(t *testing.T) {
	controller := &fakeController{}
	adapter := New(t.Context(), controller, true)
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

func TestAdapterCompletesSSODeviceAuthorization(t *testing.T) {
	timer := make(chan time.Time, 1)
	firstPoll := make(chan struct{})
	var tokenPolls int
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch request.URL.Path {
		case "/client/register":
			body := decodeJSONBody(t, request)
			if body["clientName"] != "omo-webchat" || body["clientType"] != "public" {
				t.Errorf("register body = %v", body)
			}
			writeJSON(t, writer, awssso.Registration{
				ClientID: "client-id", ClientSecret: "client-secret",
				ClientSecretExpiresAt: time.Now().Add(time.Hour).Unix(),
			})
		case "/device_authorization":
			body := decodeJSONBody(t, request)
			if body["clientId"] != "client-id" || body["startUrl"] != serverURL(request) {
				t.Errorf("device body = %v", body)
			}
			writeJSON(t, writer, awssso.DeviceAuthorization{
				DeviceCode: "device-code", UserCode: "ABCD-EFGH",
				VerificationURI: serverURL(request) + "/verify",
				ExpiresIn:       300, Interval: 5,
			})
		case "/token":
			body := decodeJSONBody(t, request)
			if body["grantType"] != awssso.DeviceGrant || body["deviceCode"] != "device-code" {
				t.Errorf("token body = %v", body)
			}
			tokenPolls++
			if tokenPolls == 1 {
				close(firstPoll)
				writer.WriteHeader(http.StatusBadRequest)
				writeJSON(t, writer, map[string]string{"error": "authorization_pending"})
				return
			}
			writeJSON(t, writer, awssso.Token{
				AccessToken: "access-private", RefreshToken: "refresh-private", ExpiresIn: 3600,
			})
		default:
			writer.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()

	controller := &fakeController{}
	adapter := New(t.Context(), controller, true)
	adapter.sso = awssso.NewClient(server.Client())
	adapter.sso.OIDCEndpoint = func(string) string { return server.URL }
	adapter.after = func(time.Duration) <-chan time.Time { return timer }
	flow, err := adapter.Begin(t.Context(), toolauth.Subject{UserID: "alice"}, "sso-device", toolauth.Fields{
		"profile":   toolauth.NewValue("engineering", false),
		"startUrl":  toolauth.NewValue(server.URL, false),
		"ssoRegion": toolauth.NewValue("us-east-1", false),
		"accountId": toolauth.NewValue("123456789012", false),
		"roleName":  toolauth.NewValue("AdministratorAccess", false),
		"region":    toolauth.NewValue("us-west-2", false),
	})
	if err != nil {
		t.Fatal(err)
	}
	if step := flow.Step(); step.Kind != toolauth.StepDevice || step.UserCode != "ABCD-EFGH" {
		t.Fatalf("device step = %+v", step)
	}
	waitCtx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	select {
	case <-firstPoll:
	case <-waitCtx.Done():
		t.Fatal("AWS SSO flow did not begin polling")
	}
	timer <- time.Now()
	select {
	case <-flow.Done():
	case <-waitCtx.Done():
		t.Fatal("AWS SSO flow did not complete")
	}
	if step := flow.Step(); step.Kind != toolauth.StepDone {
		t.Fatalf("completed step = %+v", step)
	}
	if controller.ssoState.AccessToken != "access-private" ||
		controller.ssoState.RefreshToken != "refresh-private" ||
		controller.ssoState.Profile != "engineering" {
		t.Fatalf("stored SSO state = %+v", controller.ssoState)
	}
}

func TestAdapterStoresRolesAnywhereProfile(t *testing.T) {
	controller := &fakeController{}
	adapter := New(t.Context(), controller, true)
	state, err := adapter.Submit(
		t.Context(), toolauth.Subject{UserID: "alice"}, "roles-anywhere", toolauth.Fields{
			"profile":         toolauth.NewValue("edge", false),
			"region":          toolauth.NewValue("us-east-1", false),
			"certificate":     toolauth.NewValue("certificate-private", true),
			"privateKey":      toolauth.NewValue("key-private", true),
			"trustAnchorArn":  toolauth.NewValue("trust-arn", false),
			"rolesProfileArn": toolauth.NewValue("profile-arn", false),
			"roleArn":         toolauth.NewValue("role-arn", false),
			"sessionDuration": toolauth.NewValue("3600", false),
		},
	)
	if err != nil {
		t.Fatal(err)
	}
	if controller.rolesInput.Profile != "edge" ||
		controller.rolesInput.CertificatePEM != "certificate-private" ||
		controller.rolesInput.PrivateKeyPEM != "key-private" ||
		controller.rolesInput.SessionDuration != 3600 {
		t.Fatalf("roles input = %+v", controller.rolesInput)
	}
	if len(state.Identities) != 1 || state.Identities[0].Method != "roles-anywhere" {
		t.Fatalf("roles state = %+v", state)
	}
}

type fakeController struct {
	profile, accessKeyID, secretAccessKey, sessionToken, region string
	deleted                                                     bool
	ssoState                                                    awssso.State
	rolesInput                                                  accounts.AWSRolesAnywhereInput
	mu                                                          sync.Mutex
}

func (controller *fakeController) AWSAuthStatus(
	context.Context,
	string,
) (accounts.AWSAuth, error) {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	if controller.ssoState.Profile != "" && !controller.deleted {
		return accounts.AWSAuth{
			Method: "sso", Profile: controller.ssoState.Profile,
			Region: controller.ssoState.Region, Configured: true,
		}, nil
	}
	if controller.rolesInput.Profile != "" && !controller.deleted {
		return accounts.AWSAuth{
			Method: "roles-anywhere", Profile: controller.rolesInput.Profile,
			Region: controller.rolesInput.Region, Configured: true,
		}, nil
	}
	return accounts.AWSAuth{
		Method: "api-credentials", Profile: controller.profile, Region: controller.region,
		Configured: controller.profile != "" && !controller.deleted,
	}, nil
}

func (controller *fakeController) SetAWSRolesAnywhereAuth(
	_ context.Context,
	_ string,
	input accounts.AWSRolesAnywhereInput,
) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	controller.rolesInput = input
	controller.deleted = false
	return nil
}

func (controller *fakeController) SetAWSAPIAuth(
	_ context.Context,
	_ string,
	input accounts.AWSAPIAuthInput,
) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	controller.profile = input.Profile
	controller.accessKeyID = input.AccessKeyID
	controller.secretAccessKey = input.SecretAccessKey
	controller.sessionToken = input.SessionToken
	controller.region = input.Region
	controller.deleted = false
	return nil
}

func (controller *fakeController) SetAWSSSOAuth(
	_ context.Context,
	_ string,
	state awssso.State,
) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	controller.ssoState = state
	controller.deleted = false
	return nil
}

func (controller *fakeController) DeleteAWSAuth(context.Context, string) error {
	controller.mu.Lock()
	defer controller.mu.Unlock()
	controller.deleted = true
	return nil
}

func writeJSON(t *testing.T, writer http.ResponseWriter, value any) {
	t.Helper()
	writer.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(writer).Encode(value); err != nil {
		t.Errorf("encode response: %v", err)
	}
}

func decodeJSONBody(t *testing.T, request *http.Request) map[string]any {
	t.Helper()
	var body map[string]any
	if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
		t.Errorf("decode request: %v", err)
	}
	return body
}

func serverURL(request *http.Request) string {
	return "https://" + request.Host
}
