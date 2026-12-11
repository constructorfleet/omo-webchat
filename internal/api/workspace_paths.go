package api

import (
	"os"
	"path/filepath"
	"strings"
)

func (s *Server) strictProjectPaths() bool {
	return s.cfg != nil && (s.cfg.OIDCIssuer != "" || s.cfg.MultiUser)
}

func (s *Server) projectPathOverlaps(path string) (bool, error) {
	candidate, err := s.resolveProjectFolderPath(path)
	if err == errOutsideRoot {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	rootPath, err := filepath.EvalSymlinks(s.cfg.Root)
	if err != nil {
		return false, err
	}
	root, err := os.OpenRoot(rootPath)
	if err != nil {
		return false, err
	}
	defer root.Close()
	candidateRelative, err := relativeProjectPath(rootPath, candidate)
	if err != nil {
		return false, err
	}
	for _, workspace := range s.cursors.ListWorkspaces() {
		existing, err := s.resolveProjectFolderPath(workspace.Path)
		if err != nil {
			return false, err
		}
		existingRelative, err := relativeProjectPath(rootPath, existing)
		if err != nil {
			return false, err
		}
		candidateInfo, candidateErr := root.Stat(candidateRelative)
		if candidateErr != nil && !os.IsNotExist(candidateErr) {
			return false, candidateErr
		}
		existingInfo, existingErr := root.Stat(existingRelative)
		if existingErr != nil && !os.IsNotExist(existingErr) {
			return false, existingErr
		}
		if existingErr == nil {
			overlaps, err := pathHasFileIdentity(root, candidateRelative, existingInfo)
			if err != nil {
				return false, err
			}
			if overlaps {
				return true, nil
			}
		}
		if candidateErr == nil {
			overlaps, err := pathHasFileIdentity(root, existingRelative, candidateInfo)
			if err != nil {
				return false, err
			}
			if overlaps {
				return true, nil
			}
		}
	}
	return false, nil
}

func pathHasFileIdentity(root *os.Root, path string, target os.FileInfo) (bool, error) {
	for current := filepath.Clean(path); ; current = filepath.Dir(current) {
		info, err := root.Stat(current)
		if err == nil && os.SameFile(info, target) {
			return true, nil
		}
		if err != nil && !os.IsNotExist(err) {
			return false, err
		}
		parent := filepath.Dir(current)
		if parent == current {
			return false, nil
		}
	}
}

func relativeProjectPath(root, path string) (string, error) {
	relative, err := filepath.Rel(root, path)
	if err != nil || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return "", errOutsideRoot
	}
	return relative, nil
}

func (s *Server) resolvePath(p string) (string, error) {
	root, err := filepath.EvalSymlinks(s.cfg.Root)
	if err != nil {
		return "", err
	}
	relative, err := resolvePathWithin(root, p)
	if err != nil {
		return "", err
	}
	return filepath.Join(root, relative), nil
}

func (s *Server) projectPathIsSymlink(path string) (bool, error) {
	candidate := filepath.Clean(path)
	if !filepath.IsAbs(candidate) {
		candidate = filepath.Join(s.cfg.Root, candidate)
	}
	rootPath, err := filepath.EvalSymlinks(s.cfg.Root)
	if err != nil {
		return false, err
	}
	relative, err := filepath.Rel(rootPath, candidate)
	if err != nil || relative == "." || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return false, nil
	}
	parent, err := s.resolvePath(filepath.Dir(candidate))
	if err == errOutsideRoot {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	candidate = filepath.Join(parent, filepath.Base(candidate))
	root, err := os.OpenRoot(rootPath)
	if err != nil {
		return false, err
	}
	defer root.Close()
	relative, err = relativeProjectPath(rootPath, candidate)
	if err != nil {
		return false, nil
	}
	info, err := root.Lstat(relative)
	if os.IsNotExist(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return info.Mode()&os.ModeSymlink != 0, nil
}

func (s *Server) pathUsesProjectACL(path string) bool {
	if s.cursors == nil {
		return false
	}
	for _, workspace := range s.cursors.ListWorkspaces() {
		relative, err := filepath.Rel(workspace.Path, path)
		if err == nil && relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
			return true
		}
	}
	return false
}

func (s *Server) resolveProjectFolderPath(path string) (string, error) {
	if strings.TrimSpace(path) == "" {
		return s.resolvePath("")
	}
	return s.resolvePath(path)
}

var errOutsideRoot = &pathError{msg: "path is outside the allowed root"}

type pathError struct{ msg string }

func (e *pathError) Error() string { return e.msg }
