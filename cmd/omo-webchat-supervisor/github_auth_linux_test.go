//go:build linux

package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

const githubTestUser = "omo-u-abcdefghij"
const githubOtherUser = "omo-u-klmnopqrst"

func githubTestServer(t *testing.T) (*Server, <-chan githubCommand, string) {
	t.Helper()
	releasePath := filepath.Join(t.TempDir(), "release-login")
	server := newServer(
		Config{HomesDir: "/homes", UIDMin: 20_000, UIDMax: 30_000},
		os.Getuid(), "",
	)
	accounts := newFakeAccounts()
	accounts.addUser(githubTestUser, 21_001)
	accounts.addUser(githubOtherUser, 21_002)
	server.accounts = accounts
	specs := make(chan githubCommand, 16)
	server.github.makeCommand = func(ctx context.Context, spec githubCommand) *exec.Cmd {
		specs <- spec
		script := `printf '!\nFirst copy your one-time code: ABCD-1234\nOpen this URL to continue in your web browser: https://github.com/login/device?user_code=ABCD-1234\n' >&2; while [ ! -e "$1" ]; do sleep 0.01; done`
		if len(spec.args) > 1 && spec.args[1] == "status" {
			script = `printf '{"hosts":{"github.com":[{"login":"alice","active":true}]}}'`
		}
		if len(spec.args) > 1 && spec.args[1] == "logout" {
			script = `exit 0`
		}
		cmd := exec.CommandContext(ctx, "/bin/sh", "-c", script, "sh", releasePath)
		cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
		cmd.WaitDelay = commandWaitDelay
		return cmd
	}
	t.Cleanup(server.github.stopAll)
	return server, specs, releasePath
}

func githubTestLogin(t *testing.T, server *Server) privproto.GitHubAuthResult {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	result, err := server.githubAuthAs(ctx, privproto.GitHubAuthArgs{
		Username: githubTestUser, Action: privproto.GitHubAuthLogin,
	})
	if err != nil {
		t.Fatal(err)
	}
	return result.(privproto.GitHubAuthResult)
}

func TestGitHubNativeLoginRunsFixedDeviceCommandAsAccount(t *testing.T) {
	server, specs, releasePath := githubTestServer(t)
	login := githubTestLogin(t, server)
	if len(login.SessionID) != 32 ||
		login.URL != "https://github.com/login/device?user_code=ABCD-1234" ||
		login.UserCode != "ABCD-1234" {
		t.Fatalf("login = %+v", login)
	}
	spec := <-specs
	if spec.home != "/homes/"+githubTestUser || spec.account.UID != 21_001 ||
		!reflect.DeepEqual(spec.args, []string{
			"auth", "login", "--web", "--git-protocol", "https", "--skip-ssh-key", "--expiring",
		}) {
		t.Fatalf("GitHub command spec = %+v", spec)
	}

	pending, err := server.githubAuthAs(t.Context(), privproto.GitHubAuthArgs{
		Username: githubTestUser, Action: privproto.GitHubAuthPoll, SessionID: login.SessionID,
	})
	if err != nil || pending.(privproto.GitHubAuthResult).Done {
		t.Fatalf("pending poll = %+v, %v", pending, err)
	}
	if err := os.WriteFile(releasePath, []byte("approved"), 0o600); err != nil {
		t.Fatal(err)
	}
	server.github.mu.Lock()
	session := server.github.sessions[login.SessionID]
	server.github.mu.Unlock()
	if session == nil {
		t.Fatal("GitHub login session disappeared before completion")
	}
	select {
	case <-session.done:
	case <-time.After(2 * time.Second):
		t.Fatal("GitHub login process did not finish")
	}
	result, err := server.githubAuthAs(t.Context(), privproto.GitHubAuthArgs{
		Username: githubTestUser, Action: privproto.GitHubAuthPoll, SessionID: login.SessionID,
	})
	if err != nil || !result.(privproto.GitHubAuthResult).Authenticated {
		t.Fatalf("completed poll = %+v, %v", result, err)
	}
}

func TestGitHubNativeLoginCancelAndSessionOwnership(t *testing.T) {
	server, _, _ := githubTestServer(t)
	login := githubTestLogin(t, server)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	_, otherErr := server.githubAuthAs(ctx, privproto.GitHubAuthArgs{
		Username: githubOtherUser, Action: privproto.GitHubAuthPoll, SessionID: login.SessionID,
	})
	_, unknownErr := server.githubAuthAs(ctx, privproto.GitHubAuthArgs{
		Username: githubOtherUser, Action: privproto.GitHubAuthPoll,
		SessionID: strings.Repeat("f", 32),
	})
	if otherErr == nil || unknownErr == nil || otherErr.Error() != unknownErr.Error() {
		t.Fatalf("cross-user=%v unknown=%v", otherErr, unknownErr)
	}
	cancelled, err := server.githubAuthAs(ctx, privproto.GitHubAuthArgs{
		Username: githubTestUser, Action: privproto.GitHubAuthCancel, SessionID: login.SessionID,
	})
	if err != nil || !cancelled.(privproto.GitHubAuthResult).Done {
		t.Fatalf("cancel = %+v, %v", cancelled, err)
	}
}

func TestGitHubStatusAndLogoutUseOnlyNativeConfigCommands(t *testing.T) {
	server, specs, _ := githubTestServer(t)
	status, err := server.githubAuthAs(t.Context(), privproto.GitHubAuthArgs{
		Username: githubTestUser, Action: privproto.GitHubAuthStatus,
	})
	if err != nil || !status.(privproto.GitHubAuthResult).Authenticated {
		t.Fatalf("status = %+v, %v", status, err)
	}
	if spec := <-specs; !reflect.DeepEqual(spec.args, []string{
		"auth", "status", "--hostname", "github.com", "--json", "hosts",
	}) {
		t.Fatalf("status args = %q", spec.args)
	}
	if _, err := server.githubAuthAs(t.Context(), privproto.GitHubAuthArgs{
		Username: githubTestUser, Action: privproto.GitHubAuthLogout,
	}); err != nil {
		t.Fatal(err)
	}
	if spec := <-specs; !reflect.DeepEqual(spec.args, []string{
		"auth", "status", "--hostname", "github.com", "--json", "hosts",
	}) {
		t.Fatalf("logout status args = %q", spec.args)
	}
	if spec := <-specs; !reflect.DeepEqual(spec.args, []string{
		"auth", "logout", "--hostname", "github.com", "--user", "alice",
	}) {
		t.Fatalf("logout args = %q", spec.args)
	}
}

func TestGitHubAuthOutputRejectsUntrustedURLsAndOverflow(t *testing.T) {
	output := &githubAuthOutput{prompt: make(chan struct{}), cancel: func() {}}
	if _, err := output.Write([]byte(
		"First copy your one-time code: ABCD-1234\nhttps://attacker.example/login/device\n",
	)); err != nil {
		t.Fatal(err)
	}
	if _, _, err := output.loginDetails(); err == nil {
		t.Fatal("untrusted device URL was accepted")
	}

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	output = &githubAuthOutput{prompt: make(chan struct{}), cancel: cancel}
	if _, err := output.Write([]byte(strings.Repeat("x", githubAuthOutputLimit+1))); !errors.Is(err, errGitHubAuthOutput) {
		t.Fatalf("overflow error = %v", err)
	}
	if ctx.Err() == nil {
		t.Fatal("overflow did not stop the login process")
	}
}

func TestGitHubProductionCommandPinsUserAndConfigDirectory(t *testing.T) {
	spec := githubCommand{
		account: account{UID: 21_001, GID: 21_002}, groups: []int{21_002, 21_003},
		home: "/homes/" + githubTestUser, helper: "/usr/local/bin/omo-webchat-supervisor",
		gh: "/usr/local/libexec/gh", args: []string{"auth", "login", "--web"},
	}
	command := newGitHubCommand(t.Context(), spec)
	if command.Path != spec.helper || command.Dir != spec.home ||
		!command.SysProcAttr.Setsid ||
		command.SysProcAttr.Credential.Uid != 21_001 ||
		command.SysProcAttr.Credential.Gid != 21_002 {
		t.Fatalf("command = %+v", command)
	}
	if !reflect.DeepEqual(command.Args, []string{
		spec.helper, roleEngineExec, spec.gh, "auth", "login", "--web",
	}) {
		t.Fatalf("args = %q", command.Args)
	}
	for _, expected := range []string{
		"HOME=" + spec.home,
		"GH_CONFIG_DIR=" + spec.home + "/.config/gh",
		"GH_PROMPT_DISABLED=1",
		"GH_NO_UPDATE_NOTIFIER=1",
	} {
		if !slicesContains(command.Env, expected) {
			t.Fatalf("environment %q missing %q", expected, command.Env)
		}
	}
}
