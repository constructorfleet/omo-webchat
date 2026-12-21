package projecthooks

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"unicode"
)

// Registry order, not toggle order, determines which ref the comparisons see.
var newSessionHooks = []struct {
	id  string
	run func(repository) (string, error)
}{
	{"fetchDefaultBranch", repository.fetchDefaultBranch},
	{"uncommittedChanges", repository.uncommittedChanges},
	{"branchDivergence", repository.branchDivergence},
	{"recentCommits", repository.recentCommits},
	{"dependencyChanges", repository.dependencyChanges},
}

func IDs() []string {
	ids := make([]string, len(newSessionHooks))
	for i, hook := range newSessionHooks {
		ids[i] = hook.id
	}
	return ids
}

func ValidSelection(ids []string) bool {
	if len(ids) == 0 || len(ids) > len(newSessionHooks) {
		return false
	}
	known := IDs()
	for i, id := range ids {
		if !slices.Contains(known, id) || slices.Contains(ids[:i], id) {
			return false
		}
	}
	return true
}

type Message struct {
	ID      string `json:"id"`
	Message string `json:"message"`
}

type Result struct {
	Failed          []string  `json:"failedHooks,omitempty"`
	Messages        []Message `json:"hookMessages,omitempty"`
	WorktreePath    string    `json:"worktreePath,omitempty"`
	WorktreeCreated bool      `json:"worktreeCreated,omitempty"`
}

const maxMessage = 1024

// ValidFor limits untrusted worker output to one result per requested ID.
func (r Result) ValidFor(ids []string) bool {
	if len(r.Messages)+len(r.Failed) > len(ids) {
		return false
	}
	seen := make(map[string]bool)
	for _, id := range r.Failed {
		if !slices.Contains(ids, id) || seen[id] {
			return false
		}
		seen[id] = true
	}
	for _, msg := range r.Messages {
		if !slices.Contains(ids, msg.ID) || seen[msg.ID] || len(msg.Message) > maxMessage {
			return false
		}
		seen[msg.ID] = true
	}
	return true
}

func short(text string, limit int) string {
	text = strings.ToValidUTF8(text, "�")
	if len(text) <= limit {
		return text
	}
	return strings.ToValidUTF8(text[:limit-len("…")], "") + "…"
}

func singleLine(text string) string {
	return strings.Map(func(c rune) rune {
		if unicode.IsControl(c) || unicode.Is(unicode.Cf, c) {
			return ' '
		}
		return c
	}, text)
}

// Run never searches parent folders. In a worker, dir is "." after fchdir
// and the supervisor owns the timeout and process group.
func Run(ctx context.Context, git, dir string, worker bool, ids []string) (Result, error) {
	if !ValidSelection(ids) {
		return Result{}, errors.New("invalid project hooks")
	}
	if _, err := os.Lstat(filepath.Join(dir, ".git")); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return Result{}, nil
		}
		return Result{}, err
	}
	repo := newRepository(ctx, git, dir, worker)
	var result Result
	for _, hook := range newSessionHooks {
		if !slices.Contains(ids, hook.id) {
			continue
		}
		message, err := hook.run(repo)
		if err != nil {
			result.Failed = append(result.Failed, hook.id)
		} else if message != "" {
			result.Messages = append(result.Messages, Message{hook.id, short(message, maxMessage)})
		}
	}
	return result, nil
}

func (r repository) uncommittedChanges() (string, error) {
	out, err := r.run("--no-optional-locks", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all")
	if err != nil || out == "" {
		return "", err
	}
	var changed, untracked int
	for entry := range strings.SplitSeq(out, "\x00") {
		if strings.HasPrefix(entry, "?? ") {
			untracked++
		} else if entry != "" {
			changed++
		}
	}
	return fmt.Sprintf("Changed: %d, untracked: %d", changed, untracked), nil
}

func (r repository) branchDivergence() (string, error) {
	branch, err := r.run("branch", "--show-current")
	if err != nil {
		return "", err
	}
	if branch == "" {
		branch = "Detached HEAD"
	}
	base, err := r.defaultBranch()
	if err != nil {
		return "", err
	}
	out, err := r.run("rev-list", "--left-right", "--count", "HEAD...refs/remotes/origin/"+base, "--")
	if err != nil {
		return "", err
	}
	ahead, behind, ok := strings.Cut(out, "\t")
	if !ok {
		return "", errors.New("invalid divergence counts")
	}
	return fmt.Sprintf("%s: %s ahead, %s behind origin/%s", singleLine(branch), ahead, behind, singleLine(base)), nil
}

func (r repository) recentCommits() (string, error) {
	out, err := r.run("log", "--no-show-signature", "-5", "--format=%s", "HEAD", "--")
	if err != nil {
		return "", err
	}
	subjects := strings.Split(out, "\n")
	for i, subject := range subjects {
		subjects[i] = "• " + short(singleLine(subject), 190)
	}
	return strings.Join(subjects, "\n"), nil
}

func (r repository) dependencyChanges() (string, error) {
	base, err := r.defaultBranch()
	if err != nil {
		return "", err
	}
	args := []string{"diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", "-z",
		"HEAD", "refs/remotes/origin/" + base, "--"}
	for _, name := range []string{"go.mod", "go.sum", "package.json", "package-lock.json",
		"bun.lock", "bun.lockb", "yarn.lock", "pnpm-lock.yaml", "Cargo.toml", "Cargo.lock",
		"pyproject.toml", "poetry.lock", "uv.lock", "requirements*.txt"} {
		args = append(args, ":(glob)**/"+name)
	}
	out, err := r.run(args...)
	if err != nil || out == "" {
		return "", err
	}
	paths := strings.Split(strings.TrimSuffix(out, "\x00"), "\x00")
	for i, path := range paths {
		paths[i] = singleLine(path)
	}
	return strings.Join(paths, "\n"), nil
}
