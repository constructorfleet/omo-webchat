// Package projecthooks implements fixed operations shared by the local server
// and the supervisor's unprivileged project worker.
package projecthooks

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/procexec"
)

const Timeout = 3 * time.Second

type repository struct {
	run           func(...string) (string, error)
	defaultBranch func() (string, error)
}

// Bound even successful commands: a repository may have very large log
// subjects or millions of untracked paths. Never report partial counts.
type gitOutput struct{ strings.Builder }

func (b *gitOutput) Write(p []byte) (int, error) {
	if b.Len()+len(p) > 4<<20 {
		return 0, errors.New("git output too large")
	}
	return b.Builder.Write(p)
}

func newRepository(ctx context.Context, git, dir string, worker bool) repository {
	// Inherited GIT_COMMON_DIR and similar overrides can redirect ref writes
	// even when the working directory and GIT_DIR are set explicitly.
	var env []string
	for _, entry := range os.Environ() {
		if !strings.HasPrefix(entry, "GIT_") {
			env = append(env, entry)
		}
	}
	env = append(env, "LC_ALL=C", "GIT_TERMINAL_PROMPT=0", "GIT_ASKPASS=false",
		"GIT_SSH_COMMAND=ssh -o BatchMode=yes", "GIT_DIR=.git", "GIT_ALLOW_PROTOCOL=https:ssh:file")
	config := []string{"-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "credential.interactive=false"}
	if worker {
		env = append(env, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null", "GIT_ALLOW_PROTOCOL=https:ssh")
		config = append(config, "-c", "credential.helper=")
	}
	run := func(args ...string) (string, error) {
		cmd := exec.CommandContext(ctx, git, append(config, args...)...)
		cmd.Dir, cmd.Env = dir, env
		cmd.WaitDelay = 200 * time.Millisecond
		if !worker {
			procexec.SetupCommand(cmd)
			cmd.Cancel = func() error { return procexec.SignalGroup(cmd.Process.Pid, syscall.SIGKILL) }
		}
		// Never forward Git diagnostics: remote URLs may contain credentials.
		var out gitOutput
		cmd.Stdout = &out
		if err := cmd.Run(); err != nil {
			return "", fmt.Errorf("git %s: %w", args[0], err)
		}
		return strings.TrimSuffix(out.String(), "\n"), nil
	}
	return repository{run, sync.OnceValues(func() (string, error) { return resolveDefaultBranch(run) })}
}

func resolveDefaultBranch(run func(...string) (string, error)) (string, error) {
	const prefix = "refs/remotes/origin/"
	ref, err := run("symbolic-ref", "--quiet", prefix+"HEAD")
	branch, ok := strings.CutPrefix(ref, prefix)
	if err != nil || !ok {
		info, err := run("remote", "show", "origin")
		if err != nil {
			return "", err
		}
		branch = ""
		for line := range strings.SplitSeq(info, "\n") {
			if name, found := strings.CutPrefix(strings.TrimSpace(line), "HEAD branch: "); found {
				branch = name
				break
			}
		}
	}
	if branch == "" || branch == "(unknown)" || strings.HasPrefix(branch, "-") {
		return "", errors.New("cannot determine origin default branch")
	}
	if _, err := run("check-ref-format", "refs/heads/"+branch); err != nil {
		return "", err
	}
	return branch, nil
}

func (r repository) fetchDefaultBranch() (string, error) {
	branch, err := r.defaultBranch()
	if err != nil {
		return "", err
	}
	// Ignore configured destination refspecs: only refresh origin/<branch>.
	_, err = r.run("fetch", "--no-tags", "--no-prune", "--no-recurse-submodules", "--no-auto-maintenance",
		"--refmap=+refs/heads/*:refs/remotes/origin/*", "--", "origin", branch)
	return "", err
}
