//go:build linux

package workspaceruntime

import (
	"errors"
	"fmt"
	"os"
	"syscall"
)

func lockGeneration(record Record, operation string) (func() error, error) {
	if !identifier.MatchString(record.Profile.Generation) || !identifier.MatchString(operation) {
		return nil, ErrInvalid
	}
	root, err := OpenDirectory(record.Profile.TaskStateRoot)
	if err != nil {
		return nil, err
	}
	info, err := root.Stat(".")
	if err != nil {
		return nil, errors.Join(err, root.Close())
	}
	if info.Mode().Perm() != 0o700 {
		return nil, errors.Join(ErrIdentityChanged, root.Close())
	}
	if err := checkOwner(info); err != nil {
		return nil, errors.Join(err, root.Close())
	}
	file, err := root.OpenFile(generationLockName(record), os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return nil, errors.Join(err, root.Close())
	}
	info, err = file.Stat()
	if err != nil {
		return nil, errors.Join(err, file.Close(), root.Close())
	}
	if !info.Mode().IsRegular() || info.Mode().Perm() != 0o600 {
		return nil, errors.Join(ErrIdentityChanged, file.Close(), root.Close())
	}
	if err := checkOwner(info); err != nil {
		return nil, errors.Join(err, file.Close(), root.Close())
	}
	if err := syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		fileCloseErr := file.Close()
		rootCloseErr := root.Close()
		if errors.Is(err, syscall.EWOULDBLOCK) || errors.Is(err, syscall.EAGAIN) {
			return nil, errors.Join(ErrRetained, fileCloseErr, rootCloseErr)
		}
		return nil, errors.Join(fmt.Errorf("lock runtime generation: %w", err), fileCloseErr, rootCloseErr)
	}
	return func() error {
		lockErr := syscall.Flock(int(file.Fd()), syscall.LOCK_UN)
		fileCloseErr := file.Close()
		rootCloseErr := root.Close()
		return errors.Join(lockErr, fileCloseErr, rootCloseErr)
	}, nil
}
