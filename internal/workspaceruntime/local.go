package workspaceruntime

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// LocalBackend is only used in actual single-user mode. Multi-user creation
// runs these Git operations in the supervisor's dropped-credential worker.
type LocalBackend struct{}

func (LocalBackend) Create(ctx context.Context, r Record) (Identity, error) {
	if runtime.GOOS != "linux" {
		return Identity{}, ErrUnsupported
	}
	if err := r.Validate(); err != nil {
		return Identity{}, err
	}
	if r.Profile.Mode == "shared" {
		return seedShared(ctx, r)
	}
	// Reuse a chat namespace only with a matching retirement receipt.
	if r.Reuse == nil {
		if _, err := os.Lstat(filepath.Dir(r.Profile.TaskStateRoot)); !errors.Is(err, os.ErrNotExist) {
			return Identity{}, errors.Join(ErrIdentityChanged, err)
		}
	} else if err := ValidateReuse(r); err != nil {
		return Identity{}, err
	}
	if _, err := os.Lstat(r.Profile.ArtifactRoot); !errors.Is(err, os.ErrNotExist) {
		return Identity{}, errors.Join(ErrIdentityChanged, err)
	}
	paths := append([]string{filepath.Join(r.Profile.WorkspaceRoot, ".omo", "webchat-runtime", "v1"), filepath.Join(r.AgentDir, "sessions", "webchat-private")}, privatePaths(r)...)
	for _, path := range paths {
		if err := mkdirPrivate(ctx, path); err != nil {
			return Identity{}, err
		}
	}
	if err := excludeSource(ctx, r.Profile.WorkspaceRoot); err != nil {
		return Identity{}, err
	}
	return Seed(ctx, r)
}
func (LocalBackend) Inspect(ctx context.Context, r Record) (Identity, error) { return Inspect(ctx, r) }

func (LocalBackend) Destroy(ctx context.Context, r Record) error {
	return Destroy(ctx, r)
}

func seedShared(ctx context.Context, r Record) (Identity, error) {
	source, err := directoryIdentity(r.Profile.WorkspaceRoot)
	if err != nil {
		return Identity{}, err
	}
	if source != r.Identity.Source {
		return Identity{}, ErrIdentityChanged
	}
	paths := append([]string{filepath.Join(r.Profile.WorkspaceRoot, ".omo", "webchat-runtime", "v1")}, privatePaths(r)...)
	for _, path := range paths {
		if err := mkdirPrivate(ctx, path); err != nil {
			return Identity{}, err
		}
		if err := checkPrivate(path); err != nil {
			return Identity{}, err
		}
	}
	if err := excludeSource(ctx, r.Profile.WorkspaceRoot); err != nil {
		return Identity{}, err
	}
	repository, err := directoryIdentity(filepath.Join(r.Profile.ArtifactRoot, "repo.git"))
	if err != nil {
		return Identity{}, err
	}
	return Identity{Source: source, Repository: repository, Worktree: source}, nil
}

func mkdirPrivate(ctx context.Context, path string) error {
	if _, err := directoryIdentity(path); err == nil {
		return nil
	}
	parent := filepath.Dir(path)
	if parent == path {
		return ErrInvalid
	}
	if err := mkdirPrivate(ctx, parent); err != nil {
		return err
	}
	root, err := OpenDirectory(parent)
	if err != nil {
		return err
	}
	defer root.Close()
	name := filepath.Base(path)
	if err := root.Mkdir(name, 0o700); err != nil {
		return err
	}
	// Mode 0700 blocks inherited access immediately; clear default ACLs before
	// Git or copied children can inherit them. Never widen existing directories.
	dir, err := root.Open(name)
	if err != nil {
		return err
	}
	defer dir.Close()
	cmd := exec.CommandContext(ctx, "setfacl", "-P", "-b", "-k", "--", "/proc/self/fd/3")
	cmd.ExtraFiles = []*os.File{dir}
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("private runtime ACL: %w: %s", err, out)
	}
	return checkPrivate(path)
}

func excludeSource(ctx context.Context, source string) error {
	if _, err := os.Lstat(filepath.Join(source, ".git")); errors.Is(err, os.ErrNotExist) {
		return nil
	} else if err != nil {
		return err
	}
	out, err := gitCommand(ctx, source, "rev-parse", "--path-format=absolute", "--git-common-dir")
	if err != nil {
		return err
	}
	common := strings.TrimSpace(out)
	if strings.Contains(filepath.ToSlash(common), "/.omo/webchat-runtime/") {
		return ErrIdentityChanged
	}
	root, err := OpenDirectory(filepath.Join(common, "info"))
	if err != nil {
		return err
	}
	defer root.Close()
	existing, err := root.ReadFile("exclude")
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if len(existing) > 1<<20 {
		return ErrInvalid
	}
	lines := strings.Split(strings.TrimSpace(string(existing)), "\n")
	if lines[len(lines)-1] == ".omo/" || lines[len(lines)-1] == "/.omo/" {
		return nil
	}
	lock, err := root.OpenFile("exclude.lock", os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	defer root.Remove("exclude.lock")
	if len(existing) > 0 && existing[len(existing)-1] != '\n' {
		existing = append(existing, '\n')
	}
	_, writeErr := lock.Write(append(existing, []byte(".omo/\n")...))
	syncErr := lock.Sync()
	closeErr := lock.Close()
	if err := errors.Join(writeErr, syncErr, closeErr); err != nil {
		return err
	}
	return root.Rename("exclude.lock", "exclude")
}
