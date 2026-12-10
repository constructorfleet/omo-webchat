package credentialbroker

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
)

func TestAWSSSORefreshesTokenAndReturnsProcessCredentials(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	server := httptest.NewTLSServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		switch request.URL.Path {
		case "/token":
			var body map[string]any
			if err := json.NewDecoder(request.Body).Decode(&body); err != nil {
				t.Errorf("decode refresh request: %v", err)
			}
			if body["grantType"] != awssso.RefreshGrant || body["refreshToken"] != "old-refresh" {
				t.Errorf("refresh body = %v", body)
			}
			writeBrokerJSON(t, writer, awssso.Token{
				AccessToken: "new-access", RefreshToken: "new-refresh", ExpiresIn: 3600,
			})
		case "/federation/credentials":
			if request.Header.Get("x-amz-sso_bearer_token") != "new-access" {
				t.Errorf("bearer token = %q", request.Header.Get("x-amz-sso_bearer_token"))
			}
			writeBrokerJSON(t, writer, map[string]awssso.RoleCredentials{
				"roleCredentials": {
					AccessKeyID: "ASIAEXAMPLE", SecretAccessKey: "secret",
					SessionToken: "session", Expiration: now.Add(time.Hour).UnixMilli(),
				},
			})
		default:
			writer.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	client := awssso.NewClient(server.Client())
	client.OIDCEndpoint = func(string) string { return server.URL }
	client.PortalEndpoint = func(string) string { return server.URL }
	state := awssso.State{
		Version: 1, Profile: "engineering", SSORegion: "us-east-1",
		AccountID: "123456789012", RoleName: "AdministratorAccess",
		ClientID: "client", ClientSecret: "secret",
		ClientSecretExpiresAt: now.Add(time.Hour).Unix(),
		AccessToken:           "expired", RefreshToken: "old-refresh",
		AccessTokenExpiresAt: now.Add(-time.Minute),
	}
	path := filepath.Join(t.TempDir(), "aws.sso.json")
	raw, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	credentials, err := AWSSSO(t.Context(), path, client, func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	if credentials.Version != 1 || credentials.AccessKeyID != "ASIAEXAMPLE" ||
		credentials.SecretAccessKey != "secret" || credentials.SessionToken != "session" ||
		!credentials.Expiration.Equal(now.Add(time.Hour)) {
		t.Fatalf("process credentials = %+v", credentials)
	}
	updatedRaw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var updated awssso.State
	if err := json.Unmarshal(updatedRaw, &updated); err != nil {
		t.Fatal(err)
	}
	if updated.AccessToken != "new-access" || updated.RefreshToken != "new-refresh" {
		t.Fatalf("updated state = %+v", updated)
	}
}

func writeBrokerJSON(t *testing.T, writer http.ResponseWriter, value any) {
	t.Helper()
	writer.Header().Set("Content-Type", "application/json")
	if err := json.NewEncoder(writer).Encode(value); err != nil {
		t.Errorf("encode response: %v", err)
	}
}
