//go:build !linux

package workspaceruntime

import (
	"errors"
	"os"
)

func filesystemSpace(*os.Root) (FilesystemSpace, error) {
	return FilesystemSpace{}, errors.ErrUnsupported
}
