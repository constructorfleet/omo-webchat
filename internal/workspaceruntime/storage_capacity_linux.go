//go:build linux

package workspaceruntime

import (
	"golang.org/x/sys/unix"
	"os"
)

func filesystemSpace(root *os.Root) (FilesystemSpace, error) {
	file, err := root.Open(".")
	if err != nil {
		return FilesystemSpace{}, err
	}
	defer file.Close()
	var stat unix.Statfs_t
	if err := unix.Fstatfs(int(file.Fd()), &stat); err != nil {
		return FilesystemSpace{}, err
	}
	return FilesystemSpace{TotalBytes: stat.Blocks * uint64(stat.Bsize), AvailableBytes: stat.Bavail * uint64(stat.Bsize)}, nil
}
