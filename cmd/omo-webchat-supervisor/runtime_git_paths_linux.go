//go:build linux

package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

// Git administration is data, never a command run with supervisor privileges.
// Linked/separate gitdirs are supported only inside the configured root, with
// every component pinned and private registered ancestors excluded.
func (p runtimeProvisioner) sourceGitDirectory(project *os.File, protected runtimeInodes) (*os.File, error) {
	fd, err := openBeneath(int(project.Fd()), ".git", unix.O_RDONLY|unix.O_NONBLOCK)
	if errors.Is(err, unix.ENOENT) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	git := fileFromFD(fd, filepath.Join(project.Name(), ".git"))
	private, err := protected.contains(git)
	if err != nil || private {
		git.Close()
		return nil, errors.Join(err, reject("private inode is not source Git administration"))
	}
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		git.Close()
		return nil, err
	}
	if stat.Mode&unix.S_IFMT != unix.S_IFDIR {
		text, err := readGitPointer(git)
		git.Close()
		if err != nil {
			return nil, err
		}
		path, ok := strings.CutPrefix(text, "gitdir: ")
		if !ok {
			return nil, reject("invalid source gitdir file")
		}
		git, err = p.openPublicDirectory(project.Name(), path, protected)
		if err != nil {
			return nil, err
		}
	}
	fd, err = openBeneath(int(git.Fd()), "commondir", unix.O_RDONLY|unix.O_NONBLOCK)
	if errors.Is(err, unix.ENOENT) {
		return git, nil
	}
	if err != nil {
		git.Close()
		return nil, err
	}
	common := fileFromFD(fd, "commondir")
	path, err := readGitPointer(common)
	err = errors.Join(err, common.Close())
	if err != nil {
		git.Close()
		return nil, err
	}
	defer git.Close()
	return p.openPublicDirectory(git.Name(), path, protected)
}

func readGitPointer(file *os.File) (string, error) {
	var stat unix.Stat_t
	if err := unix.Fstat(int(file.Fd()), &stat); err != nil {
		return "", err
	}
	if stat.Mode&unix.S_IFMT != unix.S_IFREG || stat.Nlink != 1 {
		return "", reject("Git pointer must be a single-link regular file")
	}
	data, err := io.ReadAll(io.LimitReader(file, 4097))
	if err != nil {
		return "", err
	}
	text := strings.TrimSpace(string(data))
	if len(data) > 4096 || text == "" || strings.ContainsAny(text, "\n\r\x00") {
		return "", reject("invalid Git pointer")
	}
	return text, nil
}

func (p runtimeProvisioner) openPublicDirectory(base, path string, protected runtimeInodes) (*os.File, error) {
	candidate := path
	if !filepath.IsAbs(candidate) {
		candidate = filepath.Join(base, candidate)
	}
	candidate = filepath.Clean(candidate)
	rel, ok := beneath(p.staging.Name(), candidate)
	if !ok || privproto.PrivatePath(candidate) {
		return nil, reject("source Git administration outside public root")
	}
	pinned, dir, err := protected.openTarget(int(p.staging.Fd()), rel)
	if err != nil {
		return nil, err
	}
	defer pinned.Close()
	if !dir {
		return nil, reject("source Git administration is not a directory")
	}
	fd, err := openBeneath(int(pinned.Fd()), ".", unix.O_RDONLY|unix.O_DIRECTORY)
	if err != nil {
		return nil, err
	}
	return fileFromFD(fd, candidate), nil
}
