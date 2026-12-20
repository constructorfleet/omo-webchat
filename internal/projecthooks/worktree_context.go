package projecthooks

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

type projectContextLink struct {
	directory string
	name      string
	source    string
}

func linkProjectContext(projectPath, worktreePath string) error {
	projectRoot, err := os.OpenRoot(projectPath)
	if err != nil {
		return fmt.Errorf("open project root: %w", err)
	}
	defer projectRoot.Close()
	if err := projectRoot.Mkdir(".omo", 0o755); err != nil && !errors.Is(err, os.ErrExist) {
		return fmt.Errorf("create project OmO directory: %w", err)
	}
	omoRoot, err := projectRoot.OpenRoot(".omo")
	if err != nil {
		return fmt.Errorf("open project OmO directory: %w", err)
	}
	defer omoRoot.Close()
	if err := omoRoot.Mkdir("webchat", 0o755); err != nil && !errors.Is(err, os.ErrExist) {
		return fmt.Errorf("create project Webchat state directory: %w", err)
	}
	webchatInfo, err := omoRoot.Lstat("webchat")
	if err != nil {
		return fmt.Errorf("inspect project Webchat state directory: %w", err)
	}
	if !webchatInfo.IsDir() || webchatInfo.Mode()&os.ModeSymlink != 0 {
		return errors.New("project Webchat state path is not a real directory")
	}

	worktreeRoot, err := os.OpenRoot(worktreePath)
	if err != nil {
		return fmt.Errorf("open session worktree: %w", err)
	}
	defer worktreeRoot.Close()

	for _, link := range []projectContextLink{
		{directory: ".senpi", name: "hooks.json", source: filepath.Join(projectPath, ".senpi", "hooks.json")},
		{directory: ".omo", name: "rules", source: filepath.Join(projectPath, ".omo", "rules")},
		{directory: ".omo", name: "webchat", source: filepath.Join(projectPath, ".omo", "webchat")},
	} {
		if err := addProjectContextLink(worktreeRoot, worktreePath, link); err != nil {
			return err
		}
	}
	return nil
}

func addProjectContextLink(worktreeRoot *os.Root, worktreePath string, link projectContextLink) error {
	if _, err := os.Lstat(link.source); errors.Is(err, os.ErrNotExist) {
		return nil
	} else if err != nil {
		return fmt.Errorf("inspect shared project path: %w", err)
	}
	if err := worktreeRoot.Mkdir(link.directory, 0o755); err != nil && !errors.Is(err, os.ErrExist) {
		return fmt.Errorf("create session %s directory: %w", link.directory, err)
	}
	directoryRoot, err := worktreeRoot.OpenRoot(link.directory)
	if err != nil {
		return fmt.Errorf("open session %s directory: %w", link.directory, err)
	}
	defer directoryRoot.Close()
	if _, err := directoryRoot.Lstat(link.name); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("inspect session %s path: %w", link.directory, err)
	}
	target, err := filepath.Rel(filepath.Join(worktreePath, link.directory), link.source)
	if err != nil {
		return fmt.Errorf("resolve shared project path: %w", err)
	}
	if err := directoryRoot.Symlink(target, link.name); err != nil && !errors.Is(err, os.ErrExist) {
		return fmt.Errorf("link shared project path: %w", err)
	}
	return nil
}

func removeProjectContextLinks(projectPath, worktreePath string) error {
	worktreeRoot, err := os.OpenRoot(worktreePath)
	if err != nil {
		return fmt.Errorf("open session worktree: %w", err)
	}
	defer worktreeRoot.Close()

	for _, link := range []projectContextLink{
		{directory: ".senpi", name: "hooks.json", source: filepath.Join(projectPath, ".senpi", "hooks.json")},
		{directory: ".omo", name: "rules", source: filepath.Join(projectPath, ".omo", "rules")},
		{directory: ".omo", name: "webchat", source: filepath.Join(projectPath, ".omo", "webchat")},
	} {
		directoryRoot, err := worktreeRoot.OpenRoot(link.directory)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return fmt.Errorf("open session %s directory: %w", link.directory, err)
		}
		info, err := directoryRoot.Lstat(link.name)
		if errors.Is(err, os.ErrNotExist) {
			if err := directoryRoot.Close(); err != nil {
				return fmt.Errorf("close session %s directory: %w", link.directory, err)
			}
			continue
		}
		if err != nil {
			if closeErr := directoryRoot.Close(); closeErr != nil {
				err = errors.Join(err, closeErr)
			}
			return fmt.Errorf("inspect session %s path: %w", link.directory, err)
		}
		if info.Mode()&os.ModeSymlink != 0 {
			target, err := directoryRoot.Readlink(link.name)
			expected, pathErr := filepath.Rel(filepath.Join(worktreePath, link.directory), link.source)
			if err != nil || pathErr != nil {
				if closeErr := directoryRoot.Close(); closeErr != nil {
					err = errors.Join(err, closeErr)
				}
				return fmt.Errorf("resolve session %s link: %w", link.directory, errors.Join(err, pathErr))
			}
			if filepath.Clean(target) == filepath.Clean(expected) {
				if err := directoryRoot.Remove(link.name); err != nil {
					if closeErr := directoryRoot.Close(); closeErr != nil {
						err = errors.Join(err, closeErr)
					}
					return fmt.Errorf("remove session %s link: %w", link.directory, err)
				}
			}
		}
		if err := directoryRoot.Close(); err != nil {
			return fmt.Errorf("close session %s directory: %w", link.directory, err)
		}
	}
	return nil
}
