//go:build linux

package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"

	"golang.org/x/sys/unix"
)

// excludeRuntime appends only an effective final rule, preserving source ignore
// content. The lock/rename convention matches Git's exclusion-file writers.
func (p runtimeProvisioner) excludeRuntime(ctx context.Context, project *os.File) error {
	protected, err := p.s.protectedRuntimeInodes(ctx)
	if err != nil {
		return err
	}
	git, err := p.sourceGitDirectory(project, protected)
	if err != nil {
		return fmt.Errorf("open source Git directory: %w", err)
	}
	if git == nil {
		return nil
	}
	defer git.Close()
	info, err := openRuntimeParent(git, "info")
	if err != nil {
		return err
	}
	defer info.Close()
	private, err := protected.contains(info)
	if err != nil {
		return err
	}
	if private {
		return reject("private inode is not source Git info")
	}
	lockFD, err := createBeneath(int(info.Fd()), "exclude.lock", unix.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("lock Git exclude: %w", err)
	}
	lock := fileFromFD(lockFD, "exclude.lock")
	defer lock.Close()
	defer unix.Unlinkat(int(info.Fd()), "exclude.lock", 0)
	var data []byte
	var stat unix.Stat_t
	existingFD, err := openBeneath(int(info.Fd()), "exclude", unix.O_RDONLY|unix.O_NONBLOCK)
	if err == nil {
		existing := fileFromFD(existingFD, "exclude")
		defer existing.Close()
		if err := unix.Fstat(existingFD, &stat); err != nil {
			return err
		}
		if stat.Mode&unix.S_IFMT != unix.S_IFREG || stat.Nlink != 1 {
			return reject("Git exclude must be a single-link regular file")
		}
		data, err = io.ReadAll(io.LimitReader(existing, 1<<20))
	}
	if err != nil && !errors.Is(err, unix.ENOENT) {
		return err
	}
	if len(data) == 1<<20 {
		return reject("Git exclude exceeds limit")
	}
	lines := bytes.Split(bytes.TrimSpace(data), []byte("\n"))
	last := bytes.TrimSpace(lines[len(lines)-1])
	if bytes.Equal(last, []byte(".omo/")) || bytes.Equal(last, []byte("/.omo/")) {
		return nil
	}
	if len(data) != 0 && data[len(data)-1] != '\n' {
		data = append(data, '\n')
	}
	data = append(data, []byte(".omo/\n")...)
	if _, err := lock.Write(data); err != nil {
		return err
	}
	if existingFD >= 0 {
		if err := lock.Chown(int(stat.Uid), int(stat.Gid)); err != nil {
			return err
		}
		if err := lock.Chmod(os.FileMode(stat.Mode & 0o777)); err != nil {
			return err
		}
	} else if err := lock.Chmod(0o644); err != nil {
		return err
	}
	if err := lock.Sync(); err != nil {
		return err
	}
	if err := unix.Renameat(int(info.Fd()), "exclude.lock", int(info.Fd()), "exclude"); err != nil {
		return err
	}
	return info.Sync()
}
