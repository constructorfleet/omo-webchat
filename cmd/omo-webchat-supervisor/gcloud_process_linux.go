//go:build linux

package main

import (
	"context"
	"errors"
	"io"
	"net/url"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

const gcloudSessionTTL = 10 * time.Minute
const gcloudOutputLimit = 64 << 10

type gcloudCommand struct {
	account account
	groups  []int
	home    string
	helper  string
	args    []string
}

func newGCloudCommand(ctx context.Context, spec gcloudCommand) *exec.Cmd {
	argv := append([]string{roleEngineExec, "/usr/bin/gcloud"}, spec.args...)
	cmd := exec.CommandContext(ctx, spec.helper, argv...)
	cmd.Dir = spec.home
	cmd.Env = []string{
		"PATH=/usr/bin:/bin", "LANG=C.UTF-8", "TERM=dumb", "HOME=" + spec.home,
		"CLOUDSDK_CONFIG=" + filepath.Join(spec.home, ".config", "gcloud"),
		"CLOUDSDK_CORE_DISABLE_USAGE_REPORTING=true",
		"CLOUDSDK_COMPONENT_MANAGER_DISABLE_UPDATE_CHECK=true",
		"CLOUDSDK_SURVEY_DISABLE_PROMPTS=1",
		"PYTHONUNBUFFERED=1",
	}
	cmd.SysProcAttr = &syscall.SysProcAttr{
		Setsid: true,
		Credential: &syscall.Credential{
			Uid: uint32(spec.account.UID), Gid: uint32(spec.account.GID),
			Groups: toUint32(spec.groups),
		},
	}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = commandWaitDelay
	return cmd
}

var gcloudURLPattern = regexp.MustCompile(`https://[^\s<>"']+`)
var gcloudPromptPattern = regexp.MustCompile(`(?i)(enter|paste)[^\r\n]{0,256}(code|output)[^\r\n]{0,256}:`)
var errGCloudOutput = errors.New("gcloud output exceeds 64 KiB")

type gcloudOutput struct {
	mu       sync.Mutex
	data     []byte
	prompt   chan struct{}
	once     sync.Once
	cancel   context.CancelFunc
	overflow bool
}

func (output *gcloudOutput) Write(data []byte) (int, error) {
	output.mu.Lock()
	defer output.mu.Unlock()
	room := gcloudOutputLimit - len(output.data)
	output.data = append(output.data, data[:min(room, len(data))]...)
	if len(data) > room {
		output.overflow = true
		output.cancel()
		return len(data), errGCloudOutput
	}
	if gcloudPromptPattern.Match(output.data) && gcloudURLPattern.Match(output.data) {
		output.once.Do(func() { close(output.prompt) })
	}
	return len(data), nil
}

func (output *gcloudOutput) loginURL() (string, error) {
	output.mu.Lock()
	defer output.mu.Unlock()
	if output.overflow {
		return "", errGCloudOutput
	}
	raw := gcloudURLPattern.FindString(string(output.data))
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil {
		return "", errors.New("gcloud did not return an https login URL")
	}
	return raw, nil
}

func (output *gcloudOutput) activeAccount() (string, error) {
	output.mu.Lock()
	defer output.mu.Unlock()
	if output.overflow {
		return "", errGCloudOutput
	}
	value := strings.TrimSpace(string(output.data))
	if err := privproto.ValidateGCloudAccount(value); err != nil {
		return "", err
	}
	return value, nil
}

type gcloudSession struct {
	id       string
	username string
	cmd      *exec.Cmd
	stdin    io.WriteCloser
	output   *gcloudOutput
	cancel   context.CancelFunc
	done     chan struct{}
	err      error
	resumed  bool
}

type gcloudSessions struct {
	mu          sync.Mutex
	sessions    map[string]*gcloudSession
	makeCommand func(context.Context, gcloudCommand) *exec.Cmd
}

func newGCloudSessions() *gcloudSessions {
	return &gcloudSessions{
		sessions: make(map[string]*gcloudSession), makeCommand: newGCloudCommand,
	}
}

func (table *gcloudSessions) reap(session *gcloudSession) {
	session.err = session.cmd.Wait()
	session.cancel()
	_ = session.stdin.Close()
	table.mu.Lock()
	delete(table.sessions, session.id)
	table.mu.Unlock()
	close(session.done)
}

func (table *gcloudSessions) stopAll() {
	table.mu.Lock()
	sessions := make([]*gcloudSession, 0, len(table.sessions))
	for _, session := range table.sessions {
		sessions = append(sessions, session)
		session.cancel()
	}
	table.mu.Unlock()
	for _, session := range sessions {
		<-session.done
	}
}
