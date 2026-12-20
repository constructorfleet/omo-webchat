//go:build linux

package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/unix"
)

// runtimeDirectory records immutable ownership and inode identity in trusted
// supervisor state. A user-created marker grants no adoption authority.
type runtimeDirectory struct {
	Path          string
	UID, GID      int
	Mode          uint32
	Device, Inode uint64
}

type runtimeProvisioner struct {
	s      *Server
	ledger *os.File
	// staging is the configured trusted root on the destination filesystem,
	// never a project/user-writable parent. mkdir/open cannot adopt a swapped inode.
	staging *os.File
}

func (p runtimeProvisioner) directory(ctx context.Context, parent *os.File, spec runtimeDirectory) (*os.File, error) {
	name := filepath.Base(spec.Path)
	fd, err := openBeneath(int(parent.Fd()), name, unix.O_RDONLY|unix.O_DIRECTORY)
	created := false
	var file *os.File
	if errors.Is(err, unix.ENOENT) {
		stage := ".webchat-runtime-" + rand.Text()
		if err := unix.Mkdirat(int(p.staging.Fd()), stage, 0o700); err != nil {
			return nil, fmt.Errorf("stage runtime: %w", err)
		}
		defer unix.Unlinkat(int(p.staging.Fd()), stage, unix.AT_REMOVEDIR)
		fd, err = openBeneath(int(p.staging.Fd()), stage, unix.O_RDONLY|unix.O_DIRECTORY)
		if err != nil {
			return nil, err
		}
		file = fileFromFD(fd, spec.Path)
		if err := p.s.privateDirectoryACL(ctx, file, spec); err != nil {
			file.Close()
			return nil, err
		}
		if err := unix.Renameat2(int(p.staging.Fd()), stage, int(parent.Fd()), name, unix.RENAME_NOREPLACE); err != nil {
			file.Close()
			return nil, fmt.Errorf("publish runtime directory: %w", err)
		}
		created = true
	} else if err != nil {
		return nil, fmt.Errorf("open runtime directory: %w", err)
	} else {
		file = fileFromFD(fd, spec.Path)
	}
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		file.Close()
		return nil, err
	}
	spec.Device, spec.Inode = stat.Dev, stat.Ino
	if int(stat.Uid) != spec.UID || int(stat.Gid) != spec.GID || stat.Mode&0o7777 != spec.Mode {
		file.Close()
		return nil, reject("runtime ownership/mode collision: %s", spec.Path)
	}
	if err := p.record(spec, created); err != nil {
		file.Close()
		return nil, err
	}
	if err := p.s.checkPrivateDirectoryACL(ctx, file, spec.Mode); err != nil {
		file.Close()
		return nil, err
	}
	return file, nil
}

func (p runtimeProvisioner) tree(ctx context.Context, parent *os.File, spec runtimeDirectory) (*os.File, error) {
	rel, err := filepath.Rel(parent.Name(), spec.Path)
	if err != nil {
		return nil, err
	}
	current := parent
	for _, name := range strings.Split(rel, string(filepath.Separator)) {
		nextSpec := spec
		nextSpec.Path = filepath.Join(current.Name(), name)
		next, err := p.directory(ctx, current, nextSpec)
		if current != parent {
			current.Close()
		}
		if err != nil {
			return nil, err
		}
		current = next
	}
	return current, nil
}

func (s *Server) privateDirectoryACL(ctx context.Context, file *os.File, spec runtimeDirectory) error {
	if err := s.setfacl(ctx, []*os.File{file}, []string{"-P", "-b", "-k", "--", setfaclDirOperand}); err != nil {
		return err
	}
	if err := file.Chmod(os.FileMode(spec.Mode)); err != nil {
		return fmt.Errorf("runtime mode: %w", err)
	}
	if err := file.Chown(spec.UID, spec.GID); err != nil {
		return fmt.Errorf("runtime owner: %w", err)
	}
	return nil
}

func (s *Server) checkPrivateDirectoryACL(ctx context.Context, file *os.File, mode uint32) error {
	out, err := s.run.Run(ctx, command{Path: s.tools.getfacl, Args: []string{"-c", "-n", "-p", "--", setfaclDirOperand}, Files: []*os.File{file}})
	if err != nil {
		return err
	}
	want := "user::rwx\ngroup::---\nother::---\n\n"
	if mode == 0o711 {
		want = "user::rwx\ngroup::--x\nother::--x\n\n"
	}
	if string(out) != want {
		return reject("runtime ACL collision: %s", file.Name())
	}
	return nil
}

// Only .omo itself is adopted. Its contents and permissions are preserved;
// everything below webchat-runtime requires an independently registered inode.
func openRuntimeParent(parent *os.File, name string) (*os.File, error) {
	if err := unix.Mkdirat(int(parent.Fd()), name, 0o755); err != nil && !errors.Is(err, unix.EEXIST) {
		return nil, err
	}
	fd, err := openBeneath(int(parent.Fd()), name, unix.O_RDONLY|unix.O_DIRECTORY)
	if err != nil {
		return nil, err
	}
	return fileFromFD(fd, filepath.Join(parent.Name(), name)), nil
}
