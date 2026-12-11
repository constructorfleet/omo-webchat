//go:build linux

package main

import (
	"context"
	"errors"
	"net/url"
	"os/exec"
	"path/filepath"
	"regexp"
	"sync"
	"syscall"
	"time"
)

const githubAuthSessionTTL = 15 * time.Minute
const githubAuthOutputLimit = 64 << 10

type githubCommand struct {
	account account
	groups  []int
	home    string
	helper  string
	gh      string
	args    []string
}

func newGitHubCommand(ctx context.Context, spec githubCommand) *exec.Cmd {
	argv := append([]string{roleEngineExec, spec.gh}, spec.args...)
	cmd := exec.CommandContext(ctx, spec.helper, argv...)
	cmd.Dir = spec.home
	cmd.Env = []string{
		"PATH=/usr/local/bin:/usr/bin:/bin", "LANG=C.UTF-8", "TERM=dumb", "NO_COLOR=1",
		"HOME=" + spec.home,
		"GH_CONFIG_DIR=" + filepath.Join(spec.home, ".config", "gh"),
		"GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1",
		"GIT_TERMINAL_PROMPT=0",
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

var (
	githubCodePattern   = regexp.MustCompile(`(?i)one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})`)
	githubURLPattern    = regexp.MustCompile(`https://github\.com/login/device(?:\?[^\s<>"']*)?`)
	errGitHubAuthOutput = errors.New("GitHub CLI auth output exceeds 64 KiB")
)

type githubAuthOutput struct {
	mu       sync.Mutex
	data     []byte
	prompt   chan struct{}
	once     sync.Once
	cancel   context.CancelFunc
	overflow bool
}

func (output *githubAuthOutput) Write(data []byte) (int, error) {
	output.mu.Lock()
	defer output.mu.Unlock()
	room := githubAuthOutputLimit - len(output.data)
	output.data = append(output.data, data[:min(room, len(data))]...)
	if len(data) > room {
		output.overflow = true
		output.cancel()
		return len(data), errGitHubAuthOutput
	}
	if githubCodePattern.Match(output.data) && githubURLPattern.Match(output.data) {
		output.once.Do(func() { close(output.prompt) })
	}
	return len(data), nil
}

func (output *githubAuthOutput) loginDetails() (string, string, error) {
	output.mu.Lock()
	defer output.mu.Unlock()
	if output.overflow {
		return "", "", errGitHubAuthOutput
	}
	codeMatch := githubCodePattern.FindSubmatch(output.data)
	rawURL := githubURLPattern.Find(output.data)
	if len(codeMatch) != 2 {
		return "", "", errors.New("GitHub CLI did not return a device code")
	}
	code := string(codeMatch[1])
	parsed, err := url.Parse(string(rawURL))
	if err != nil || parsed.Scheme != "https" || parsed.Host != "github.com" ||
		parsed.User != nil || parsed.Path != "/login/device" || parsed.Fragment != "" {
		return "", "", errors.New("GitHub CLI did not return a valid device URL")
	}
	query, err := url.ParseQuery(parsed.RawQuery)
	if err != nil || len(query) > 1 ||
		(len(query) == 1 && (len(query["user_code"]) != 1 || query.Get("user_code") != code)) {
		return "", "", errors.New("GitHub CLI returned an invalid device URL")
	}
	return string(rawURL), code, nil
}

type githubAuthSession struct {
	id       string
	username string
	cmd      *exec.Cmd
	cancel   context.CancelFunc
	done     chan struct{}
	err      error
}

type githubAuthSessions struct {
	mu          sync.Mutex
	sessions    map[string]*githubAuthSession
	makeCommand func(context.Context, githubCommand) *exec.Cmd
}

func newGitHubAuthSessions() *githubAuthSessions {
	return &githubAuthSessions{
		sessions: make(map[string]*githubAuthSession), makeCommand: newGitHubCommand,
	}
}

func (table *githubAuthSessions) reap(session *githubAuthSession) {
	session.err = session.cmd.Wait()
	session.cancel()
	close(session.done)
}

func (table *githubAuthSessions) stopAll() {
	table.mu.Lock()
	sessions := make([]*githubAuthSession, 0, len(table.sessions))
	for _, session := range table.sessions {
		sessions = append(sessions, session)
		session.cancel()
	}
	table.mu.Unlock()
	for _, session := range sessions {
		select {
		case <-session.done:
		default:
			session.cancel()
			<-session.done
		}
	}
}
