package workspaceruntime

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

func gitCommand(ctx context.Context, dir string, args ...string) (string, error) {
	fixed := []string{"-c", "safe.directory=" + dir, "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-C", dir}
	cmd := exec.CommandContext(ctx, "git", append(fixed, args...)...)
	for _, entry := range os.Environ() {
		if !strings.HasPrefix(entry, "GIT_") {
			cmd.Env = append(cmd.Env, entry)
		}
	}
	cmd.Env = append(cmd.Env, "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL=/dev/null", "GIT_TERMINAL_PROMPT=0", "GIT_OPTIONAL_LOCKS=0", "GIT_AUTHOR_NAME=Webchat snapshot", "GIT_AUTHOR_EMAIL=webchat@localhost", "GIT_COMMITTER_NAME=Webchat snapshot", "GIT_COMMITTER_EMAIL=webchat@localhost")
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("private git %s: %w: %s", args[0], err, out)
	}
	return strings.TrimSpace(string(out)), nil
}

// Seed initializes only registered, empty private storage. Source Git is read
// through fetch (no hardlinks/alternates); commits exist exclusively in repo.git.
func Seed(ctx context.Context, r Record) (Identity, error) {
	if err := r.Validate(); err != nil {
		return Identity{}, err
	}
	for _, path := range privatePaths(r) {
		if err := checkPrivate(path); err != nil {
			return Identity{}, err
		}
	}
	source, err := directoryIdentity(r.Profile.WorkspaceRoot)
	if err != nil {
		return Identity{}, err
	}
	if source != r.Identity.Source {
		return Identity{}, ErrIdentityChanged
	}
	repo := filepath.Join(r.Profile.ArtifactRoot, "repo.git")
	files, err := os.ReadDir(repo)
	if err != nil {
		return Identity{}, err
	}
	if len(files) != 0 {
		return Identity{}, ErrRetained
	}
	if _, err := gitCommand(ctx, repo, "init", "--bare", "--template=", "."); err != nil {
		return Identity{}, err
	}
	sourceCommit := ""
	if _, err := os.Lstat(filepath.Join(r.Profile.WorkspaceRoot, ".git")); err == nil {
		// show-ref distinguishes an unborn repository without treating all Git
		// failures as an empty source. A symbolic HEAD without a ref is unborn.
		head, headErr := gitCommand(ctx, r.Profile.WorkspaceRoot, "rev-parse", "--verify", "HEAD")
		if headErr == nil {
			sourceCommit = head
			if _, err := gitCommand(ctx, repo, "fetch", "--no-tags", "--no-write-fetch-head", "--no-auto-maintenance", r.Profile.WorkspaceRoot, head+":refs/webchat/source"); err != nil {
				return Identity{}, err
			}
		} else {
			ref, err := gitCommand(ctx, r.Profile.WorkspaceRoot, "symbolic-ref", "HEAD")
			if err != nil {
				return Identity{}, errors.Join(headErr, err)
			}
			if _, err := gitCommand(ctx, r.Profile.WorkspaceRoot, "show-ref", "--verify", "--quiet", ref); err == nil {
				return Identity{}, headErr
			} else {
				var exit *exec.ExitError
				if !errors.As(err, &exit) || exit.ExitCode() != 1 {
					return Identity{}, errors.Join(headErr, err)
				}
			}
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return Identity{}, err
	}
	base := sourceCommit
	if base == "" {
		tree, err := gitCommand(ctx, repo, "hash-object", "-w", "-t", "tree", "--stdin")
		if err != nil {
			return Identity{}, err
		}
		base, err = gitCommand(ctx, repo, "commit-tree", tree, "-m", "Private empty baseline")
		if err != nil {
			return Identity{}, err
		}
	}
	if err := os.Mkdir(r.CWD(), 0o700); err != nil {
		return Identity{}, err
	}
	if _, err := gitCommand(ctx, repo, "worktree", "add", "--no-checkout", "--detach", r.CWD(), base); err != nil {
		return Identity{}, err
	}
	if err := os.Mkdir(filepath.Join(repo, "info"), 0o700); err != nil {
		return Identity{}, err
	}
	if err := os.WriteFile(filepath.Join(repo, "info", "exclude"), []byte(".omo/\n"), 0o600); err != nil {
		return Identity{}, err
	}
	if err := snapshot(ctx, r.Profile.WorkspaceRoot, r.CWD()); err != nil {
		return Identity{}, err
	}
	if _, err := gitCommand(ctx, r.CWD(), "add", "-A", "-f", "--", ".", ":(exclude).omo"); err != nil {
		return Identity{}, err
	}
	tree, err := gitCommand(ctx, r.CWD(), "write-tree")
	if err != nil {
		return Identity{}, err
	}
	commit, err := gitCommand(ctx, repo, "commit-tree", tree, "-p", base, "-m", "Private source snapshot")
	if err != nil {
		return Identity{}, err
	}
	if _, err := gitCommand(ctx, r.CWD(), "update-ref", "HEAD", commit); err != nil {
		return Identity{}, err
	}
	r.Identity.SourceCommit, r.Identity.Baseline = sourceCommit, commit
	return Inspect(ctx, r)
}

// Inspect is also the admission authority for reuse. It does not clean, reset,
// checkout, commit or overwrite existing work, including dirty/untracked work.
func Inspect(ctx context.Context, r Record) (Identity, error) {
	if err := r.Validate(); err != nil {
		return Identity{}, err
	}
	source, err := directoryIdentity(r.Profile.WorkspaceRoot)
	if err != nil {
		return Identity{}, err
	}
	if source != r.Identity.Source {
		return Identity{}, ErrIdentityChanged
	}
	if r.Profile.Mode == "shared" {
		for _, path := range privatePaths(r) {
			if err := checkPrivate(path); err != nil {
				return Identity{}, err
			}
		}
		repository, err := directoryIdentity(filepath.Join(r.Profile.ArtifactRoot, "repo.git"))
		if err != nil {
			return Identity{}, err
		}
		identity := Identity{Source: source, Repository: repository, Worktree: source}
		if identity != r.Identity {
			return Identity{}, ErrIdentityChanged
		}
		return identity, nil
	}
	for _, path := range append(privatePaths(r), r.CWD()) {
		if err := checkPrivate(path); err != nil {
			return Identity{}, err
		}
	}
	repo := filepath.Join(r.Profile.ArtifactRoot, "repo.git")
	for _, path := range []string{filepath.Join(repo, "objects", "info", "alternates"), filepath.Join(repo, "objects", "info", "http-alternates")} {
		if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
			return Identity{}, errors.Join(ErrIdentityChanged, err)
		}
	}
	common, err := gitCommand(ctx, r.CWD(), "rev-parse", "--path-format=absolute", "--git-common-dir")
	if err != nil {
		return Identity{}, err
	}
	if common != repo {
		return Identity{}, ErrIdentityChanged
	}
	repository, err := directoryIdentity(repo)
	if err != nil {
		return Identity{}, err
	}
	worktree, err := directoryIdentity(r.CWD())
	if err != nil {
		return Identity{}, err
	}
	if _, err := gitCommand(ctx, repo, "cat-file", "-e", r.Identity.Baseline+"^{commit}"); err != nil {
		return Identity{}, err
	}
	return Identity{Source: source, Repository: repository, Worktree: worktree, SourceCommit: r.Identity.SourceCommit, Baseline: r.Identity.Baseline}, nil
}

// Destroy removes only a verified, unchanged private baseline. Git's normal
// worktree removal rejects dirty work; the containing generation is removed
// only after that operation succeeds.
func Destroy(ctx context.Context, r Record) error {
	if r.Profile.Mode != "isolated" || r.Status != Ready {
		return ErrRetained
	}
	repository := filepath.Join(r.Profile.ArtifactRoot, "repo.git")
	root, err := OpenDirectory(repository)
	if err != nil {
		return err
	}
	defer root.Close()
	lock, err := root.OpenFile("webchat-worktrees.lock", os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("%w: shared Git mutation lock unavailable: %v", ErrRetained, err)
	}
	_, writeErr := lock.Write([]byte(`{"version":1,"operation":"managed-worktree"}`))
	syncErr := lock.Sync()
	closeErr := lock.Close()
	if err := errors.Join(writeErr, syncErr, closeErr); err != nil {
		_ = root.Remove("webchat-worktrees.lock")
		return err
	}
	defer root.Remove("webchat-worktrees.lock")
	actual, err := Inspect(ctx, r)
	if err != nil || actual != r.Identity {
		return errors.Join(ErrIdentityChanged, err)
	}
	childWork, err := hasChildWork(ctx, r, true)
	if err != nil {
		return err
	}
	if childWork {
		return ErrRetained
	}
	status, err := gitCommand(ctx, r.CWD(), "status", "--porcelain=v1", "--untracked-files=all")
	if err != nil {
		return err
	}
	head, err := gitCommand(ctx, r.CWD(), "rev-parse", "HEAD")
	if err != nil {
		return err
	}
	if status != "" || head != r.Identity.Baseline {
		return ErrRetained
	}
	if _, err := gitCommand(ctx, r.CWD(), "worktree", "remove", r.CWD()); err != nil {
		return err
	}
	artifactParent, err := OpenDirectory(filepath.Dir(r.Profile.ArtifactRoot))
	if err != nil {
		return err
	}
	defer artifactParent.Close()
	return artifactParent.RemoveAll(filepath.Base(r.Profile.ArtifactRoot))
}
