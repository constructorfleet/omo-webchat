package accounts

import (
	"encoding/json"
	"errors"
	"path"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestBeginGCloudWorkforceLoginWritesSafeConfigAndStartsFixedSession(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	fake := home.Client.(*privhelper.Fake)
	if err := fake.SetResult(privproto.OpGCloudAuthAs, privproto.GCloudAuthResult{
		SessionID: "0123456789abcdef0123456789abcdef",
		URL:       "https://auth.cloud.google/authorize?state=test",
	}); err != nil {
		t.Fatal(err)
	}
	session, err := manager.BeginGCloudLogin(t.Context(), account.userID, GCloudLoginInput{
		Method: GCloudLoginWorkforce, Project: "target-project",
		WorkforcePool: "employees", Provider: "company-oidc",
	})
	if err != nil {
		t.Fatal(err)
	}
	if session.SessionID != "0123456789abcdef0123456789abcdef" ||
		session.URL != "https://auth.cloud.google/authorize?state=test" {
		t.Fatalf("session = %+v", session)
	}
	dir := path.Join(account.home, ".config", "omo-webchat", "tool-auth")
	raw := home.file(t, path.Join(dir, gcloudLoginConfigFile), 0o600)
	var config gcloudWorkforceConfig
	if err := json.Unmarshal(raw, &config); err != nil {
		t.Fatal(err)
	}
	if config.Audience != "//iam.googleapis.com/locations/global/workforcePools/employees/providers/company-oidc" ||
		config.AuthURL != "https://auth.cloud.google/authorize" ||
		config.TokenURL != "https://sts.googleapis.com/v1/oauthtoken" {
		t.Fatalf("workforce config = %+v", config)
	}
	call := lastGCloudCall(t, fake)
	if call.Action != privproto.GCloudAuthLogin ||
		call.Method != privproto.GCloudLoginWorkforce {
		t.Fatalf("gcloud login args = %+v", call)
	}
	if home.exists(path.Join(dir, gcloudMethodFile)) {
		t.Fatal("starting workforce login changed the active authentication marker")
	}
}

func TestBeginGCloudLoginCancelsUnexpectedAuthorizationHost(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	fake := home.Client.(*privhelper.Fake)
	if err := fake.SetResult(privproto.OpGCloudAuthAs, privproto.GCloudAuthResult{
		SessionID: "0123456789abcdef0123456789abcdef",
		URL:       "https://attacker.invalid/authorize",
	}); err != nil {
		t.Fatal(err)
	}
	_, err := manager.BeginGCloudLogin(t.Context(), account.userID, GCloudLoginInput{
		Method: GCloudLoginOAuth, Project: "target-project",
	})
	if !errors.Is(err, ErrToolAuthExternal) {
		t.Fatalf("unexpected URL error = %v, want external", err)
	}
	calls := gcloudCalls(t, fake)
	if len(calls) != 2 || calls[1].Action != privproto.GCloudAuthCancel {
		t.Fatalf("gcloud calls = %+v, want login then cancel", calls)
	}
}

func TestResumeGCloudLoginStoresNativeIdentityWithoutExposingCode(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	fake := home.Client.(*privhelper.Fake)
	if err := fake.SetResult(privproto.OpGCloudAuthAs, privproto.GCloudAuthResult{
		Account: "alice@example.com",
	}); err != nil {
		t.Fatal(err)
	}
	status, err := manager.ResumeGCloudLogin(t.Context(), account.userID, GCloudLoginResumeInput{
		Method: GCloudLoginOAuth, Project: "target-project",
		SessionID: "0123456789abcdef0123456789abcdef",
		Code:      "4/0AX4XfWh-private-code",
	})
	if err != nil {
		t.Fatal(err)
	}
	if !status.Configured || status.Method != "oauth" ||
		status.Identity != "alice@example.com" || status.Project != "target-project" {
		t.Fatalf("native gcloud status = %+v", status)
	}
	call := lastGCloudCall(t, fake)
	if call.Action != privproto.GCloudAuthResume ||
		call.Code != "4/0AX4XfWh-private-code" {
		t.Fatalf("resume call = %+v", call)
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "private-code") {
		t.Fatal("gcloud status exposed authorization code")
	}
}

func TestResumeGCloudLoginRejectsMalformedCodeBeforeSupervisor(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	fake := home.Client.(*privhelper.Fake)
	before := len(fake.Calls())
	_, err := manager.ResumeGCloudLogin(t.Context(), account.userID, GCloudLoginResumeInput{
		Method: GCloudLoginOAuth, Project: "target-project",
		SessionID: "0123456789abcdef0123456789abcdef",
		Code:      "line one\nline two",
	})
	if !errors.Is(err, ErrToolAuthInvalid) || len(fake.Calls()) != before {
		t.Fatalf("malformed code error = %v calls=%d, want invalid and no call", err, len(fake.Calls())-before)
	}
}

func TestDeleteGCloudNativeAuthRevokesThenRemovesMarkers(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	fake := home.Client.(*privhelper.Fake)
	if err := manager.writeGCloudAuth(t.Context(), account.userID, gcloudAuthFiles{
		method: "oauth", identity: "alice@example.com", project: "target-project",
	}); err != nil {
		t.Fatal(err)
	}
	if err := manager.DeleteGCloudAuth(t.Context(), account.userID); err != nil {
		t.Fatal(err)
	}
	call := lastGCloudCall(t, fake)
	if call.Action != privproto.GCloudAuthRevoke || call.Account != "alice@example.com" {
		t.Fatalf("revoke call = %+v", call)
	}
	dir := path.Join(account.home, ".config", "omo-webchat", "tool-auth")
	for _, name := range []string{gcloudIdentityFile, gcloudMethodFile, gcloudProjectFile} {
		if home.exists(path.Join(dir, name)) {
			t.Fatalf("gcloud marker %s remains after revoke", name)
		}
	}
}

func gcloudCalls(t *testing.T, fake *privhelper.Fake) []privproto.GCloudAuthArgs {
	t.Helper()
	var calls []privproto.GCloudAuthArgs
	for _, call := range fake.Calls() {
		if call.Op != privproto.OpGCloudAuthAs {
			continue
		}
		var args privproto.GCloudAuthArgs
		if err := json.Unmarshal(call.Args, &args); err != nil {
			t.Fatal(err)
		}
		calls = append(calls, args)
	}
	return calls
}

func lastGCloudCall(t *testing.T, fake *privhelper.Fake) privproto.GCloudAuthArgs {
	t.Helper()
	calls := gcloudCalls(t, fake)
	if len(calls) == 0 {
		t.Fatal("no gcloud supervisor call")
	}
	return calls[len(calls)-1]
}
