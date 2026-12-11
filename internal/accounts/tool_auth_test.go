package accounts

import (
	"context"
	"encoding/json"
	"errors"
	"path"
	"strings"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
)

func TestToolAuthStoresAndRemovesGitHubCredentialInPrivateUserConfig(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	const otherUserID = "u-ssh-other"
	putUser(t, manager.identities, otherUserID)
	otherAccount, err := manager.Provision(context.Background(), otherUserID)
	if err != nil {
		t.Fatal(err)
	}
	home.mu.Lock()
	home.dirs[otherAccount.Home] = 0o700
	home.mu.Unlock()

	before, err := manager.ToolAuthStatus(context.Background(), account.userID, ToolAuthGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if before.Configured {
		t.Fatal("GitHub credential is configured before it is saved")
	}

	const token = "github_pat_private_marker_0123456789"
	if err := manager.SetToolAuth(context.Background(), account.userID, ToolAuthGitHub, token); err != nil {
		t.Fatal(err)
	}

	status, err := manager.ToolAuthStatus(context.Background(), account.userID, ToolAuthGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if !status.Configured || status.Tool != ToolAuthGitHub {
		t.Fatalf("status = %+v, want configured GitHub", status)
	}
	otherStatus, err := manager.ToolAuthStatus(context.Background(), otherUserID, ToolAuthGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if otherStatus.Configured {
		t.Fatal("GitHub credential was visible to another user")
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), token) {
		t.Fatal("tool auth status exposed the credential")
	}
	for _, directory := range []string{
		path.Join(account.home, ".config"),
		path.Join(account.home, ".config", "omo-webchat"),
		path.Join(account.home, ".config", "omo-webchat", "tool-auth"),
	} {
		if mode, ok := home.dirMode(directory); !ok || mode != 0o700 {
			t.Fatalf("%s = present %v mode %o, want 0700", directory, ok, mode)
		}
	}
	credentialPath := path.Join(account.home, ".config", "omo-webchat", "tool-auth", "github.token")
	if got := string(home.file(t, credentialPath, 0o600)); got != token+"\n" {
		t.Fatalf("credential content = %q, want token with one trailing newline", got)
	}
	otherCredentialPath := path.Join(otherAccount.Home, ".config", "omo-webchat", "tool-auth", "github.token")
	if home.exists(otherCredentialPath) {
		t.Fatal("GitHub credential was written to another user's home")
	}

	if err := manager.DeleteToolAuth(context.Background(), account.userID, ToolAuthGitHub); err != nil {
		t.Fatal(err)
	}
	if home.exists(credentialPath) {
		t.Fatal("GitHub credential remains after deletion")
	}
	after, err := manager.ToolAuthStatus(context.Background(), account.userID, ToolAuthGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if after.Configured {
		t.Fatal("GitHub credential remains configured after deletion")
	}
}

func TestToolAuthRejectsUnsupportedToolsAndUnsafeCredentials(t *testing.T) {
	manager, _, account := newSSHKeyFixture(t)
	for name, credential := range map[string]string{
		"empty":      "",
		"whitespace": "github_pat_has a space",
		"line break": "github_pat_first\nsecond",
		"control":    "github_pat_first\x00second",
		"too large":  strings.Repeat("a", maxToolAuthCredentialBytes+1),
	} {
		if err := manager.SetToolAuth(context.Background(), account.userID, ToolAuthGitHub, credential); !errors.Is(err, ErrToolAuthInvalid) {
			t.Errorf("%s credential error = %v, want invalid", name, err)
		}
	}
	if _, err := manager.ToolAuthStatus(context.Background(), account.userID, "aws"); !errors.Is(err, ErrToolAuthUnsupported) {
		t.Fatalf("unsupported status error = %v, want unsupported", err)
	}
	if err := manager.DeleteToolAuth(context.Background(), account.userID, "aws"); !errors.Is(err, ErrToolAuthUnsupported) {
		t.Fatalf("unsupported delete error = %v, want unsupported", err)
	}
}

func TestGitHubDeviceLoginUsesUserSupervisorAndReplacesLegacyToken(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	fake, ok := home.Client.(*privhelper.Fake)
	if !ok {
		t.Fatal("memory home does not embed the fake supervisor")
	}
	if err := manager.SetToolAuth(t.Context(), account.userID, ToolAuthGitHub, "legacy_pat_marker"); err != nil {
		t.Fatal(err)
	}
	session := privproto.GitHubAuthResult{
		SessionID: "0123456789abcdef0123456789abcdef",
		URL:       "https://github.com/login/device?user_code=ABCD-1234",
		UserCode:  "ABCD-1234",
	}
	if err := fake.SetResult(privproto.OpGitHubAuthAs, session); err != nil {
		t.Fatal(err)
	}
	started, err := manager.BeginGitHubLogin(t.Context(), account.userID)
	if err != nil {
		t.Fatal(err)
	}
	if started.SessionID != session.SessionID || started.URL != session.URL ||
		started.UserCode != session.UserCode {
		t.Fatalf("device session = %+v", started)
	}
	if err := fake.SetResult(privproto.OpGitHubAuthAs, privproto.GitHubAuthResult{
		Done: true, Authenticated: true,
	}); err != nil {
		t.Fatal(err)
	}
	state, err := manager.PollGitHubLogin(t.Context(), account.userID, started.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if !state.Done || !state.Authenticated {
		t.Fatalf("login state = %+v", state)
	}
	legacyPath := path.Join(account.home, ".config", "omo-webchat", "tool-auth", "github.token")
	if home.exists(legacyPath) {
		t.Fatal("native GitHub login left a legacy GH_TOKEN override in place")
	}

	status, err := manager.ToolAuthStatus(t.Context(), account.userID, ToolAuthGitHub)
	if err != nil {
		t.Fatal(err)
	}
	if !status.Configured || status.Method != "device" {
		t.Fatalf("native login status = %+v", status)
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "legacy_pat_marker") {
		t.Fatal("GitHub status exposed a credential")
	}
	calls := fake.Calls()
	if len(calls) < 4 {
		t.Fatalf("supervisor calls = %d, want login, write, poll, and status calls", len(calls))
	}
	for _, call := range calls {
		if call.Op != privproto.OpGitHubAuthAs {
			continue
		}
		if strings.Contains(string(call.Args), "legacy_pat_marker") {
			t.Fatal("supervisor auth request exposed the legacy credential")
		}
	}
}

func TestGitHubStatusClassifiesSupervisorFailureAsExternal(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	fake, ok := home.Client.(*privhelper.Fake)
	if !ok {
		t.Fatal("memory home does not embed the fake supervisor")
	}
	fake.Fail(privproto.OpGitHubAuthAs, errors.New("supervisor unavailable"))
	if _, err := manager.ToolAuthStatus(t.Context(), account.userID, ToolAuthGitHub); !errors.Is(err, ErrToolAuthExternal) {
		t.Fatalf("GitHub status error = %v, want external auth error", err)
	}
}

func TestGiteaSSHAuthUsesManagedKeyAndReturnsNativeAccounts(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	if _, err := manager.GenerateSSHKey(context.Background(), account.userID, SSHKeyGenerate{}); err != nil {
		t.Fatal(err)
	}
	result := privproto.GiteaAuthResult{Accounts: []privproto.GiteaAuthAccount{{
		Host: "https://gitea.example.com", User: "alice", Active: true,
		Method: "httpsign", Available: true,
	}}}
	fake, ok := home.Client.(*privhelper.Fake)
	if !ok {
		t.Fatal("memory home does not embed the fake supervisor")
	}
	if err := fake.SetResult(privproto.OpGiteaAuthAs, result); err != nil {
		t.Fatal(err)
	}

	accounts, err := manager.SetGiteaSSHAuth(
		context.Background(), account.userID, "https://gitea.example.com", DefaultSSHKeyName,
	)
	if err != nil {
		t.Fatal(err)
	}
	if len(accounts) != 1 || accounts[0].User != "alice" || accounts[0].Method != "httpsign" {
		t.Fatalf("configured accounts = %+v", accounts)
	}
	calls := fake.Calls()
	call := calls[len(calls)-1]
	var args privproto.GiteaAuthArgs
	if err := json.Unmarshal(call.Args, &args); err != nil {
		t.Fatal(err)
	}
	if call.Op != privproto.OpGiteaAuthAs || args.Action != privproto.GiteaAuthLoginSSH ||
		args.SSHKey != path.Join(account.home, ".ssh", DefaultSSHKeyName) {
		t.Fatalf("Gitea login call = %s %+v", call.Op, args)
	}

	if _, err := manager.ListGiteaAuth(context.Background(), account.userID); err != nil {
		t.Fatal(err)
	}
	calls = fake.Calls()
	if err := json.Unmarshal(calls[len(calls)-1].Args, &args); err != nil {
		t.Fatal(err)
	}
	if args.Action != privproto.GiteaAuthStatus {
		t.Fatalf("Gitea status args = %+v", args)
	}
	if _, err := manager.DeleteGiteaAuth(
		context.Background(), account.userID, "https://gitea.example.com", "alice",
	); err != nil {
		t.Fatal(err)
	}
	calls = fake.Calls()
	if err := json.Unmarshal(calls[len(calls)-1].Args, &args); err != nil {
		t.Fatal(err)
	}
	if args.Action != privproto.GiteaAuthLogout || args.Host != "https://gitea.example.com" || args.User != "alice" {
		t.Fatalf("Gitea logout args = %+v", args)
	}
}

func TestGiteaSSHAuthRejectsMissingManagedKey(t *testing.T) {
	manager, _, account := newSSHKeyFixture(t)
	if _, err := manager.SetGiteaSSHAuth(
		context.Background(), account.userID, "https://gitea.example.com", "missing",
	); !errors.Is(err, ErrSSHKeyMissing) {
		t.Fatalf("missing key error = %v, want SSH key missing", err)
	}
}

func TestGlabAuthStoresHostAndTokenSeparatelyAndReturnsOnlyHost(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	const token = "glpat-private-marker-0123456789"
	if err := manager.SetGlabAuth(
		context.Background(), account.userID, "https://GitLab.Example.com", token,
	); err != nil {
		t.Fatal(err)
	}
	status, err := manager.GlabAuthStatus(context.Background(), account.userID)
	if err != nil {
		t.Fatal(err)
	}
	if !status.Configured || status.Host != "gitlab.example.com" {
		t.Fatalf("GitLab status = %+v", status)
	}
	if status.Method != "token" {
		t.Fatalf("GitLab method = %q, want token", status.Method)
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), token) {
		t.Fatal("GitLab status exposed token")
	}
	dir := path.Join(account.home, ".config", "omo-webchat", "tool-auth")
	if got := string(home.file(t, path.Join(dir, glabHostFile), 0o600)); got != "gitlab.example.com\n" {
		t.Fatalf("GitLab host file = %q", got)
	}
	if got := string(home.file(t, path.Join(dir, glabTokenFile), 0o600)); got != token+"\n" {
		t.Fatalf("GitLab token file = %q", got)
	}
	if got := string(home.file(t, path.Join(dir, glabMethodFile), 0o600)); got != "token\n" {
		t.Fatalf("GitLab method file = %q", got)
	}
	if err := manager.DeleteGlabAuth(context.Background(), account.userID); err != nil {
		t.Fatal(err)
	}
	if home.exists(path.Join(dir, glabHostFile)) || home.exists(path.Join(dir, glabTokenFile)) {
		t.Fatal("GitLab authentication remains after deletion")
	}
}

func TestGlabAuthRejectsHostPathsAndInvalidTokens(t *testing.T) {
	manager, _, account := newSSHKeyFixture(t)
	for _, input := range []struct {
		host  string
		token string
	}{
		{host: "https://gitlab.example.com/group", token: "glpat-valid"},
		{host: "http://gitlab.example.com", token: "glpat-valid"},
		{host: "https://gitlab.example.com", token: "token with space"},
	} {
		if err := manager.SetGlabAuth(
			context.Background(), account.userID, input.host, input.token,
		); !errors.Is(err, ErrToolAuthInvalid) {
			t.Errorf("SetGlabAuth(%q) error = %v, want invalid", input.host, err)
		}
	}
}

func TestAWSAPIAuthStoresPrivateProfileWithoutReturningSecrets(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	input := AWSAPIAuthInput{
		Profile: "release", AccessKeyID: "AKIAEXAMPLE",
		SecretAccessKey: "secret-private-marker", SessionToken: "session-private-marker",
		Region: "us-east-1",
	}
	if err := manager.SetAWSAPIAuth(t.Context(), account.userID, input); err != nil {
		t.Fatal(err)
	}
	status, err := manager.AWSAuthStatus(t.Context(), account.userID)
	if err != nil {
		t.Fatal(err)
	}
	if !status.Configured || status.Method != "api-credentials" ||
		status.Profile != "release" || status.Region != "us-east-1" {
		t.Fatalf("AWS status = %+v", status)
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), input.SecretAccessKey) ||
		strings.Contains(string(encoded), input.SessionToken) {
		t.Fatal("AWS status exposed credentials")
	}
	dir := path.Join(account.home, ".config", "omo-webchat", "tool-auth")
	if got := string(home.file(t, path.Join(dir, awsMethodFile), 0o600)); got != "api-credentials\n" {
		t.Fatalf("AWS method file = %q", got)
	}
	if got := string(home.file(t, path.Join(dir, awsProfileFile), 0o600)); got != "release\n" {
		t.Fatalf("AWS profile file = %q", got)
	}
	credentials := string(home.file(t, path.Join(dir, awsCredentialsFile), 0o600))
	if !strings.Contains(credentials, "aws_access_key_id = AKIAEXAMPLE") ||
		!strings.Contains(credentials, "aws_secret_access_key = secret-private-marker") ||
		!strings.Contains(credentials, "aws_session_token = session-private-marker") {
		t.Fatalf("AWS credentials file = %q", credentials)
	}
	if got := string(home.file(t, path.Join(dir, awsConfigFile), 0o600)); got !=
		"[profile release]\nregion = us-east-1\n" {
		t.Fatalf("AWS config file = %q", got)
	}
	if err := manager.DeleteAWSAuth(t.Context(), account.userID); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{awsConfigFile, awsCredentialsFile, awsMethodFile, awsProfileFile} {
		if home.exists(path.Join(dir, name)) {
			t.Fatalf("AWS authentication file %s remains after deletion", name)
		}
	}
}

func TestAWSAPIAuthRejectsProfileAndINIInjection(t *testing.T) {
	manager, _, account := newSSHKeyFixture(t)
	valid := AWSAPIAuthInput{
		Profile: "default", AccessKeyID: "AKIAEXAMPLE",
		SecretAccessKey: "secret", Region: "us-east-1",
	}
	for _, mutate := range []func(*AWSAPIAuthInput){
		func(input *AWSAPIAuthInput) { input.Profile = "bad\n[other]" },
		func(input *AWSAPIAuthInput) { input.AccessKeyID = "key\nother=value" },
		func(input *AWSAPIAuthInput) { input.SecretAccessKey = "secret value" },
		func(input *AWSAPIAuthInput) { input.Region = "us-east-1\noutput=json" },
	} {
		input := valid
		mutate(&input)
		if err := manager.SetAWSAPIAuth(
			t.Context(), account.userID, input,
		); !errors.Is(err, ErrToolAuthInvalid) {
			t.Errorf("SetAWSAPIAuth(%+v) error = %v, want invalid", input, err)
		}
	}
}

func TestAWSSSOAuthReplacesStaticCredentialsWithPrivateBrokerState(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	if err := manager.SetAWSAPIAuth(t.Context(), account.userID, AWSAPIAuthInput{
		Profile: "default", AccessKeyID: "AKIAEXAMPLE",
		SecretAccessKey: "secret", Region: "us-east-1",
	}); err != nil {
		t.Fatal(err)
	}
	state := awssso.State{
		Version: 1, Profile: "engineering",
		StartURL: "https://example.awsapps.com/start", SSORegion: "us-east-1",
		AccountID: "123456789012", RoleName: "AdministratorAccess", Region: "us-west-2",
		ClientID: "client-private", ClientSecret: "client-secret-private",
		ClientSecretExpiresAt: time.Now().Add(time.Hour).Unix(),
		AccessToken:           "access-private", RefreshToken: "refresh-private",
		AccessTokenExpiresAt: time.Now().Add(time.Hour),
	}
	if err := manager.SetAWSSSOAuth(t.Context(), account.userID, state); err != nil {
		t.Fatal(err)
	}
	status, err := manager.AWSAuthStatus(t.Context(), account.userID)
	if err != nil {
		t.Fatal(err)
	}
	if !status.Configured || status.Method != "sso" ||
		status.Profile != "engineering" || status.Region != "us-west-2" {
		t.Fatalf("AWS SSO status = %+v", status)
	}
	dir := path.Join(account.home, ".config", "omo-webchat", "tool-auth")
	if home.exists(path.Join(dir, awsCredentialsFile)) {
		t.Fatal("static AWS credentials remain after SSO configuration")
	}
	config := string(home.file(t, path.Join(dir, awsConfigFile), 0o600))
	if config != "[profile engineering]\nregion = us-west-2\n"+
		"credential_process = /usr/local/bin/omo-tool-auth-helper aws-sso\n" {
		t.Fatalf("AWS SSO config = %q", config)
	}
	raw := home.file(t, path.Join(dir, awsSSOFile), 0o600)
	if !strings.Contains(string(raw), "client-secret-private") ||
		!strings.Contains(string(raw), "refresh-private") {
		t.Fatalf("AWS SSO state missing credentials: %s", raw)
	}
	encoded, err := json.Marshal(status)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(encoded), "access-private") ||
		strings.Contains(string(encoded), "client-secret-private") {
		t.Fatal("AWS SSO status exposed private state")
	}
}
