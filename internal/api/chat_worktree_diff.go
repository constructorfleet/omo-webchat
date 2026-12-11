package api

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"
)

const maxWorktreeDiffBytes = 1 << 20

type worktreeDiffResponse struct {
	Diff            string `json:"diff"`
	IsGitRepository bool   `json:"isGitRepository"`
}

func (s *Server) handleChatWorktreeDiff(w http.ResponseWriter, r *http.Request) {
	chat, workspace := chatFrom(r.Context()), projectFrom(r.Context()).workspace
	root, err := validatedChatCWD(workspace.Path, chat.CWD)
	if err != nil {
		s.writeFsError(w, os.ErrNotExist)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	probe := exec.CommandContext(ctx, "git", "-C", root, "rev-parse", "--is-inside-work-tree")
	probe.Env = worktreeGitEnv()
	if _, err := probe.Output(); err != nil {
		if ctx.Err() != nil {
			return
		}
		writeJSON(w, http.StatusOK, worktreeDiffResponse{})
		return
	}
	command := exec.CommandContext(ctx, "git", "-C", root, "diff", "--no-ext-diff", "--no-textconv", "--no-color", "HEAD", "--")
	command.Env = worktreeGitEnv()
	output, err := command.StdoutPipe()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read worktree diff")
		return
	}
	command.Stderr = io.Discard
	if err := command.Start(); err != nil {
		if ctx.Err() == nil {
			writeError(w, http.StatusInternalServerError, "could not read worktree diff")
		}
		return
	}
	data, readErr := io.ReadAll(io.LimitReader(output, maxWorktreeDiffBytes+1))
	if readErr != nil || len(data) > maxWorktreeDiffBytes {
		killErr := command.Process.Kill()
		waitErr := command.Wait()
		if readErr != nil {
			writeError(w, http.StatusInternalServerError, "could not read worktree diff")
			return
		}
		if killErr != nil && !errors.Is(killErr, os.ErrProcessDone) {
			s.logger.Warn("stopping oversized worktree diff failed", "err", killErr)
		}
		if waitErr != nil && ctx.Err() == nil {
			s.logger.Warn("oversized worktree diff exited with error", "err", waitErr)
		}
		writeError(w, http.StatusRequestEntityTooLarge, "worktree diff is too large")
		return
	}
	if err := command.Wait(); err != nil {
		if ctx.Err() == nil {
			writeError(w, http.StatusInternalServerError, "could not read worktree diff")
		}
		return
	}
	writeJSON(w, http.StatusOK, worktreeDiffResponse{Diff: string(data), IsGitRepository: true})
}

func worktreeGitEnv() []string {
	env := make([]string, 0, len(os.Environ())+5)
	for _, item := range os.Environ() {
		name, _, _ := strings.Cut(item, "=")
		if !strings.HasPrefix(name, "GIT_") {
			env = append(env, item)
		}
	}
	return append(env, []string{
		"GIT_MASTER=1",
		"GIT_CONFIG_NOSYSTEM=1",
		"GIT_CONFIG_GLOBAL=" + os.DevNull,
		"GIT_TERMINAL_PROMPT=0",
		"GIT_PAGER=cat",
		"GIT_OPTIONAL_LOCKS=0",
	}...)
}
