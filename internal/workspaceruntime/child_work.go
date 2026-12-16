package workspaceruntime

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

func hasChildWork(ctx context.Context, record Record, lockHeld bool) (bool, error) {
	repository := filepath.Join(record.Profile.ArtifactRoot, "repo.git")
	if !lockHeld {
		root, err := OpenDirectory(repository)
		if err != nil {
			return false, err
		}
		_, err = root.Lstat("webchat-worktrees.lock")
		closeErr := root.Close()
		if err == nil {
			return true, closeErr
		}
		if !errors.Is(err, os.ErrNotExist) || closeErr != nil {
			return false, errors.Join(err, closeErr)
		}
	}
	for _, path := range []string{
		filepath.Join(record.Profile.TaskStateRoot, "worktrees"),
		filepath.Join(record.Profile.ArtifactRoot, "tasks"),
		filepath.Join(record.Profile.ArtifactRoot, "worktrees"),
	} {
		root, err := OpenDirectory(path)
		if errors.Is(err, os.ErrNotExist) && path != filepath.Join(record.Profile.ArtifactRoot, "worktrees") {
			continue
		}
		if err != nil {
			return false, err
		}
		directory, err := root.Open(".")
		if err != nil {
			root.Close()
			return false, err
		}
		entries, err := directory.ReadDir(-1)
		dirCloseErr := directory.Close()
		closeErr := root.Close()
		if err != nil || dirCloseErr != nil || closeErr != nil {
			return false, errors.Join(err, dirCloseErr, closeErr)
		}
		for _, entry := range entries {
			if path == filepath.Join(record.Profile.ArtifactRoot, "worktrees") && entry.Name() == "primary" {
				continue
			}
			return true, nil
		}
	}
	list, err := gitCommand(ctx, repository, "worktree", "list", "--porcelain")
	if err != nil {
		return false, err
	}
	for _, line := range strings.Split(list, "\n") {
		if strings.HasPrefix(line, "worktree ") {
			worktree := strings.TrimPrefix(line, "worktree ")
			if worktree != record.CWD() && worktree != repository {
				return true, nil
			}
		}
	}
	return false, nil
}

func untrackedFingerprint(ctx context.Context, cwd string) (string, error) {
	raw, err := gitCommand(ctx, cwd, "ls-files", "--others", "--exclude-standard", "-z")
	if err != nil {
		return "", err
	}
	names := strings.Split(raw, "\x00")
	sort.Strings(names)
	root, err := OpenDirectory(cwd)
	if err != nil {
		return "", err
	}
	defer root.Close()
	hash := sha256.New()
	for _, name := range names {
		if name == "" {
			continue
		}
		if !filepath.IsLocal(name) {
			return "", fmt.Errorf("%w: unsafe untracked path", ErrIdentityChanged)
		}
		info, err := root.Lstat(name)
		if err != nil {
			return "", err
		}
		_, _ = hash.Write([]byte(name))
		_, _ = hash.Write([]byte{0})
		switch {
		case info.Mode()&os.ModeSymlink != 0:
			target, err := root.Readlink(name)
			if err != nil {
				return "", err
			}
			_, _ = hash.Write([]byte(target))
		case info.Mode().IsRegular():
			file, err := root.Open(name)
			if err != nil {
				return "", err
			}
			_, copyErr := io.Copy(hash, file)
			closeErr := file.Close()
			if err := errors.Join(copyErr, closeErr); err != nil {
				return "", err
			}
		default:
			return "", fmt.Errorf("%w: unsupported untracked path", ErrIdentityChanged)
		}
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}
