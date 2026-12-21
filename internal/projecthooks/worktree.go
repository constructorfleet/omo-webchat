package projecthooks

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	WorktreeTimeout      = 30 * time.Second
	SessionDeleteTimeout = 2 * time.Minute
)

var (
	ErrInvalidWorktreeID = errors.New("invalid worktree session id")
	ErrNotGitRepository  = errors.New("worktree-init requires a Git repository")
	ErrWorktreeMissing   = errors.New("session worktree is missing")
	ErrWorktreeConflict  = errors.New("worktree destination is not a registered session worktree")
)

type WorktreeResult struct {
	Path    string `json:"path"`
	Created bool   `json:"created"`
}

func CreateWorktree(ctx context.Context, git, projectPath, sessionID string, worker bool) (WorktreeResult, error) {
	if !ValidWorktreeID(sessionID) {
		return WorktreeResult{}, ErrInvalidWorktreeID
	}
	root, err := filepath.Abs(projectPath)
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("resolve project path: %w", err)
	}
	gitEntry, err := os.Lstat(filepath.Join(root, ".git"))
	if errors.Is(err, os.ErrNotExist) {
		return WorktreeResult{}, ErrNotGitRepository
	}
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("inspect project Git entry: %w", err)
	}
	if !gitEntry.IsDir() && !gitEntry.Mode().IsRegular() {
		return WorktreeResult{}, ErrNotGitRepository
	}
	repo := newRepository(ctx, git, root, worker)
	if _, err := repo.run("rev-parse", "--verify", "HEAD"); err != nil {
		return WorktreeResult{}, fmt.Errorf("resolve project HEAD: %w", err)
	}

	projectRoot, err := os.OpenRoot(root)
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("open project root: %w", err)
	}
	defer projectRoot.Close()
	if err := projectRoot.Mkdir(".omo", 0o755); err != nil && !errors.Is(err, os.ErrExist) {
		return WorktreeResult{}, fmt.Errorf("create project OmO directory: %w", err)
	}
	omoRoot, err := projectRoot.OpenRoot(".omo")
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("open project OmO directory: %w", err)
	}
	defer omoRoot.Close()
	if err := omoRoot.Mkdir("worktrees", 0o755); err != nil && !errors.Is(err, os.ErrExist) {
		return WorktreeResult{}, fmt.Errorf("create project worktree directory: %w", err)
	}
	worktreesRoot, err := omoRoot.OpenRoot("worktrees")
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("open project worktree directory: %w", err)
	}
	defer worktreesRoot.Close()

	destination := filepath.Join(root, ".omo", "worktrees", sessionID)
	if info, err := worktreesRoot.Lstat(sessionID); err == nil {
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return WorktreeResult{}, ErrWorktreeConflict
		}
		registered, err := repo.run("worktree", "list", "--porcelain")
		if err != nil {
			return WorktreeResult{}, fmt.Errorf("list project worktrees: %w", err)
		}
		if !containsWorktree(registered, destination) {
			return WorktreeResult{}, ErrWorktreeConflict
		}
		if err := linkProjectContext(root, destination); err != nil {
			return WorktreeResult{}, fmt.Errorf("share project configuration with session worktree: %w", err)
		}
		return WorktreeResult{Path: destination}, nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return WorktreeResult{}, fmt.Errorf("inspect worktree destination: %w", err)
	}

	if _, err := repo.run("worktree", "add", "--detach", destination, "HEAD"); err != nil {
		return WorktreeResult{}, fmt.Errorf("create session worktree: %w", err)
	}
	if err := linkProjectContext(root, destination); err != nil {
		return WorktreeResult{}, fmt.Errorf("share project configuration with session worktree: %w", err)
	}
	return WorktreeResult{Path: destination, Created: true}, nil
}

func VerifyWorktree(ctx context.Context, git, projectPath, sessionID string, worker bool) (WorktreeResult, error) {
	if !ValidWorktreeID(sessionID) {
		return WorktreeResult{}, ErrInvalidWorktreeID
	}
	root, err := filepath.Abs(projectPath)
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("resolve project path: %w", err)
	}
	gitEntry, err := os.Lstat(filepath.Join(root, ".git"))
	if errors.Is(err, os.ErrNotExist) {
		return WorktreeResult{}, ErrNotGitRepository
	}
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("inspect project Git entry: %w", err)
	}
	if !gitEntry.IsDir() && !gitEntry.Mode().IsRegular() {
		return WorktreeResult{}, ErrNotGitRepository
	}
	projectRoot, err := os.OpenRoot(root)
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("open project root: %w", err)
	}
	defer projectRoot.Close()
	omoRoot, err := projectRoot.OpenRoot(".omo")
	if errors.Is(err, os.ErrNotExist) {
		return WorktreeResult{}, ErrWorktreeMissing
	}
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("open project OmO directory: %w", err)
	}
	defer omoRoot.Close()
	worktreesRoot, err := omoRoot.OpenRoot("worktrees")
	if errors.Is(err, os.ErrNotExist) {
		return WorktreeResult{}, ErrWorktreeMissing
	}
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("open project worktree directory: %w", err)
	}
	defer worktreesRoot.Close()
	info, err := worktreesRoot.Lstat(sessionID)
	if errors.Is(err, os.ErrNotExist) {
		return WorktreeResult{}, ErrWorktreeMissing
	}
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("inspect worktree destination: %w", err)
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return WorktreeResult{}, ErrWorktreeConflict
	}
	destination := filepath.Join(root, ".omo", "worktrees", sessionID)
	registered, err := newRepository(ctx, git, root, worker).run("worktree", "list", "--porcelain")
	if err != nil {
		return WorktreeResult{}, fmt.Errorf("list project worktrees: %w", err)
	}
	if !containsWorktree(registered, destination) {
		return WorktreeResult{}, ErrWorktreeConflict
	}
	if err := linkProjectContext(root, destination); err != nil {
		return WorktreeResult{}, fmt.Errorf("share project configuration with session worktree: %w", err)
	}
	return WorktreeResult{Path: destination}, nil
}

func RemoveWorktree(ctx context.Context, git, projectPath, sessionID string, worker bool) error {
	if !ValidWorktreeID(sessionID) {
		return ErrInvalidWorktreeID
	}
	root, err := filepath.Abs(projectPath)
	if err != nil {
		return fmt.Errorf("resolve project path: %w", err)
	}
	gitEntry, err := os.Lstat(filepath.Join(root, ".git"))
	if errors.Is(err, os.ErrNotExist) {
		return ErrNotGitRepository
	}
	if err != nil {
		return fmt.Errorf("inspect project Git entry: %w", err)
	}
	if !gitEntry.IsDir() && !gitEntry.Mode().IsRegular() {
		return ErrNotGitRepository
	}
	projectRoot, err := os.OpenRoot(root)
	if err != nil {
		return fmt.Errorf("open project root: %w", err)
	}
	defer projectRoot.Close()
	omoRoot, err := projectRoot.OpenRoot(".omo")
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("open project OmO directory: %w", err)
	}
	defer omoRoot.Close()
	worktreesRoot, err := omoRoot.OpenRoot("worktrees")
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("open project worktree directory: %w", err)
	}
	defer worktreesRoot.Close()
	info, err := worktreesRoot.Lstat(sessionID)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("inspect worktree destination: %w", err)
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return ErrWorktreeConflict
	}
	destination := filepath.Join(root, ".omo", "worktrees", sessionID)
	repo := newRepository(ctx, git, root, worker)
	registered, err := repo.run("worktree", "list", "--porcelain")
	if err != nil {
		return fmt.Errorf("list project worktrees: %w", err)
	}
	if !containsWorktree(registered, destination) {
		return ErrWorktreeConflict
	}
	if err := removeProjectContextLinks(root, destination); err != nil {
		return fmt.Errorf("remove shared project context links: %w", err)
	}
	if _, err := repo.run("worktree", "remove", destination); err != nil {
		return fmt.Errorf("remove clean session worktree: %w", err)
	}
	return nil
}

func ValidWorktreeID(sessionID string) bool {
	hash, ok := strings.CutPrefix(sessionID, "chat-")
	if !ok || len(hash) != 32 {
		return false
	}
	for _, char := range hash {
		if char < '0' || char > '9' {
			if char < 'a' || char > 'f' {
				return false
			}
		}
	}
	return true
}

func containsWorktree(list, path string) bool {
	expected, expectedErr := os.Stat(path)
	for _, line := range strings.Split(list, "\n") {
		line = strings.TrimSpace(line)
		worktree, ok := strings.CutPrefix(line, "worktree ")
		if !ok {
			continue
		}
		if filepath.Clean(worktree) == filepath.Clean(path) {
			return true
		}
		if expectedErr == nil {
			registered, err := os.Stat(worktree)
			if err == nil && os.SameFile(registered, expected) {
				return true
			}
		}
	}
	return false
}
