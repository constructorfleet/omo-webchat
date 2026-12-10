//go:build linux

package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"reflect"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

const gcloudTestUser = "omo-u-abcdefghij"
const gcloudOtherUser = "omo-u-klmnopqrst"

func gcloudTestServer(t *testing.T) (*Server, <-chan gcloudCommand) {
	t.Helper()
	server := newServer(
		Config{HomesDir: "/homes", UIDMin: 20_000, UIDMax: 30_000},
		os.Getuid(), "",
	)
	accounts := newFakeAccounts()
	accounts.addUser(gcloudTestUser, 21_001)
	accounts.addUser(gcloudOtherUser, 21_002)
	server.accounts = accounts
	specs := make(chan gcloudCommand, 16)
	server.gcloud.makeCommand = func(ctx context.Context, spec gcloudCommand) *exec.Cmd {
		specs <- spec
		script := `printf 'Open https://accounts.google.com/o/oauth2/auth?state=abc\nEnter verification code: ' >&2; IFS= read -r code; test "$code" = 'one-code' || exit 12; if IFS= read -r extra; then exit 13; fi`
		if len(spec.args) > 1 && spec.args[1] == "list" {
			script = `printf 'alice@example.com\n'`
		}
		if len(spec.args) > 1 && spec.args[1] == "revoke" {
			script = `exit 0`
		}
		cmd := exec.CommandContext(ctx, "/bin/sh", "-c", script)
		cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
		cmd.WaitDelay = commandWaitDelay
		return cmd
	}
	t.Cleanup(server.gcloud.stopAll)
	return server, specs
}

func gcloudTestLogin(
	t *testing.T,
	server *Server,
	method privproto.GCloudLoginMethod,
) privproto.GCloudAuthResult {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	result, err := server.gcloudAuthAs(ctx, privproto.GCloudAuthArgs{
		Username: gcloudTestUser, Action: privproto.GCloudAuthLogin, Method: method,
	})
	if err != nil {
		t.Fatal(err)
	}
	login := result.(privproto.GCloudAuthResult)
	if len(login.SessionID) != 32 ||
		login.URL != "https://accounts.google.com/o/oauth2/auth?state=abc" {
		t.Fatalf("login = %+v", login)
	}
	return login
}

func TestGCloudLoginResumeUsesFixedCommandsAndOneInputLine(t *testing.T) {
	server, specs := gcloudTestServer(t)
	login := gcloudTestLogin(t, server, privproto.GCloudLoginOAuth)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	result, err := server.gcloudAuthAs(ctx, privproto.GCloudAuthArgs{
		Username: gcloudTestUser, Action: privproto.GCloudAuthResume,
		SessionID: login.SessionID, Code: "one-code",
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.(privproto.GCloudAuthResult).Account != "alice@example.com" {
		t.Fatalf("resume = %+v", result)
	}
	start, list := <-specs, <-specs
	if !reflect.DeepEqual(start.args, []string{"auth", "login", "--no-launch-browser"}) ||
		!reflect.DeepEqual(list.args, []string{
			"auth", "list", "--filter=status:ACTIVE", "--format=value(account)",
		}) {
		t.Fatalf("commands = %q then %q", start.args, list.args)
	}
	if start.home != "/homes/"+gcloudTestUser || start.account.UID != 21_001 {
		t.Fatalf("credentials = %+v", start)
	}
}

func TestGCloudWorkforceUsesOnlyFixedLoginConfig(t *testing.T) {
	server, specs := gcloudTestServer(t)
	gcloudTestLogin(t, server, privproto.GCloudLoginWorkforce)
	spec := <-specs
	want := []string{
		"auth", "login", "--no-launch-browser",
		"--login-config=/homes/" + gcloudTestUser +
			"/.config/omo-webchat/tool-auth/gcloud.login-config.json",
	}
	if !reflect.DeepEqual(spec.args, want) {
		t.Fatalf("args = %q", spec.args)
	}
}

func TestGCloudSessionHidesCrossUserIDsAndCancelIsIdempotent(t *testing.T) {
	server, _ := gcloudTestServer(t)
	login := gcloudTestLogin(t, server, privproto.GCloudLoginOAuth)
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	_, otherErr := server.gcloudAuthAs(ctx, privproto.GCloudAuthArgs{
		Username: gcloudOtherUser, Action: privproto.GCloudAuthResume,
		SessionID: login.SessionID, Code: "one-code",
	})
	_, unknownErr := server.gcloudAuthAs(ctx, privproto.GCloudAuthArgs{
		Username: gcloudOtherUser, Action: privproto.GCloudAuthResume,
		SessionID: strings.Repeat("f", 32), Code: "one-code",
	})
	if otherErr == nil || unknownErr == nil || otherErr.Error() != unknownErr.Error() {
		t.Fatalf("cross-user=%v unknown=%v", otherErr, unknownErr)
	}
	cancelArgs := privproto.GCloudAuthArgs{
		Username: gcloudTestUser, Action: privproto.GCloudAuthCancel,
		SessionID: login.SessionID,
	}
	if _, err := server.gcloudAuthAs(ctx, cancelArgs); err != nil {
		t.Fatal(err)
	}
	if _, err := server.gcloudAuthAs(ctx, cancelArgs); err != nil {
		t.Fatalf("repeated cancel = %v", err)
	}
}

func TestGCloudOutputKillsOnOverflowBeforePrompt(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	output := &gcloudOutput{prompt: make(chan struct{}), cancel: cancel}
	if _, err := output.Write([]byte(strings.Repeat("x", gcloudOutputLimit))); err != nil {
		t.Fatal(err)
	}
	_, err := output.Write([]byte("overflow"))
	if !errors.Is(err, errGCloudOutput) || len(output.data) != gcloudOutputLimit ||
		ctx.Err() == nil {
		t.Fatalf("overflow = %v bytes=%d ctx=%v", err, len(output.data), ctx.Err())
	}
}

func TestGCloudProductionCommandFixesIdentityAndEnvironment(t *testing.T) {
	spec := gcloudCommand{
		account: account{UID: 21_001, GID: 21_002}, groups: []int{21_002, 21_003},
		home: "/homes/" + gcloudTestUser, helper: "/usr/local/bin/omo-webchat-supervisor",
		args: []string{"auth", "login", "--no-launch-browser"},
	}
	command := newGCloudCommand(t.Context(), spec)
	if command.Path != spec.helper || command.Dir != spec.home ||
		!command.SysProcAttr.Setsid ||
		command.SysProcAttr.Credential.Uid != 21_001 ||
		command.SysProcAttr.Credential.Gid != 21_002 {
		t.Fatalf("command = %+v", command)
	}
	wantArgs := []string{
		spec.helper, roleEngineExec, "/usr/bin/gcloud",
		"auth", "login", "--no-launch-browser",
	}
	if !reflect.DeepEqual(command.Args, wantArgs) {
		t.Fatalf("args = %q, want %q", command.Args, wantArgs)
	}
	for _, expected := range []string{
		"HOME=" + spec.home,
		"CLOUDSDK_CONFIG=" + spec.home + "/.config/gcloud",
		"PYTHONUNBUFFERED=1",
	} {
		if !slicesContains(command.Env, expected) {
			t.Fatalf("environment %q missing %q", command.Env, expected)
		}
	}
}

func slicesContains(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}
