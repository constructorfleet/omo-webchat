package workspaceruntime

import (
	"fmt"
	"path/filepath"
)

func directoryIdentity(path string) (FileIdentity, error) {
	root, err := OpenDirectory(path)
	if err != nil {
		return FileIdentity{}, err
	}
	defer root.Close()
	info, err := root.Stat(".")
	if err != nil {
		return FileIdentity{}, err
	}
	return fileIdentity(info)
}

func privatePaths(r Record) []string {
	p := r.Profile
	return []string{filepath.Dir(filepath.Dir(p.TaskStateRoot)), filepath.Dir(p.TaskStateRoot), p.TaskStateRoot, filepath.Dir(p.ArtifactRoot), p.ArtifactRoot, filepath.Join(p.ArtifactRoot, "repo.git"), filepath.Join(p.ArtifactRoot, "worktrees"), filepath.Join(p.ArtifactRoot, "tmp"), filepath.Join(p.ArtifactRoot, "evidence"), filepath.Join(p.ArtifactRoot, "scripts"), filepath.Dir(p.DurableSessionDir), p.DurableSessionDir}
}

func checkPrivate(path string) error {
	root, err := OpenDirectory(path)
	if err != nil {
		return err
	}
	defer root.Close()
	info, err := root.Stat(".")
	if err != nil {
		return err
	}
	if info.Mode().Perm() != 0o700 {
		return fmt.Errorf("%w: private mode required: %s", ErrIdentityChanged, path)
	}
	return checkOwner(info)
}
