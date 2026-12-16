//go:build linux

package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"strings"

	"golang.org/x/sys/unix"
)

type (
	runtimeInode  struct{ device, inode uint64 }
	runtimeInodes map[runtimeInode]struct{}
)

// Names alone cannot authorize widening: a project writer can rename a boundary.
func (s *Server) protectedRuntimeInodes(ctx context.Context) (runtimeInodes, error) {
	stateFD, err := openTrustedDir(s.cfg.StateDir)
	if err != nil {
		return nil, err
	}
	defer unix.Close(stateFD)
	fd, err := openBeneath(stateFD, ".omo/webchat-runtime", unix.O_RDONLY|unix.O_DIRECTORY)
	if errors.Is(err, unix.ENOENT) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	ledger := fileFromFD(fd, "runtime ledger")
	defer ledger.Close()
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		return nil, err
	}
	if int(stat.Uid) != os.Geteuid() || stat.Mode&0o7777 != 0o700 {
		return nil, reject("unsafe runtime ledger")
	}
	if err := s.checkPrivateDirectoryACL(ctx, ledger, 0o700); err != nil {
		return nil, err
	}
	out := runtimeInodes{{device: stat.Dev, inode: stat.Ino}: {}}
	names, err := readDirNames(fd)
	if err != nil {
		return nil, err
	}
	for _, name := range names {
		recordFD, err := openBeneath(fd, name, unix.O_RDONLY|unix.O_NONBLOCK)
		if err != nil {
			return nil, err
		}
		file := fileFromFD(recordFD, name)
		var record runtimeDirectory
		err = json.NewDecoder(io.LimitReader(file, 4096)).Decode(&record)
		err = errors.Join(err, file.Close())
		if err != nil {
			return nil, err
		}
		out[runtimeInode{device: record.Device, inode: record.Inode}] = struct{}{}
	}
	return out, nil
}

func (protected runtimeInodes) contains(file *os.File) (bool, error) {
	var stat unix.Stat_t
	if err := unix.Fstat(int(file.Fd()), &stat); err != nil {
		return false, err
	}
	_, exists := protected[runtimeInode{device: stat.Dev, inode: stat.Ino}]
	return exists, nil
}

// Pin and check every ancestor so direct requests cannot bypass a renamed
// private boundary by selecting an unregistered file beneath it.
func (protected runtimeInodes) openTarget(rootFD int, rel string) (*os.File, bool, error) {
	parentFD := rootFD
	var current *os.File
	var isDir bool
	for _, name := range strings.Split(rel, "/") {
		next, dir, err := openACLTarget(parentFD, name)
		if current != nil {
			current.Close()
		}
		if err != nil {
			return nil, false, err
		}
		private, err := protected.contains(next)
		if err != nil || private {
			next.Close()
			return nil, false, errors.Join(err, reject("ACL target crosses registered runtime"))
		}
		current, isDir, parentFD = next, dir, int(next.Fd())
	}
	return current, isDir, nil
}
