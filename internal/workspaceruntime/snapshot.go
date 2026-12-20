package workspaceruntime

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func snapshot(ctx context.Context, source, destination string) error {
	src, err := OpenDirectory(source)
	if err != nil {
		return err
	}
	defer src.Close()
	dst, err := OpenDirectory(destination)
	if err != nil {
		return err
	}
	defer dst.Close()
	return fs.WalkDir(src.FS(), ".", func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if path == "." {
			return nil
		}
		if entry.Name() == ".git" || privproto.PrivatePath(path) {
			if entry.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		info, err := src.Lstat(path)
		if err != nil {
			return err
		}
		switch {
		case info.IsDir():
			return dst.Mkdir(path, 0o700)
		case info.Mode()&os.ModeSymlink != 0:
			target, err := src.Readlink(path)
			if err != nil {
				return err
			}
			resolved := filepath.Clean(filepath.Join(filepath.Dir(path), target))
			if filepath.IsAbs(target) || resolved == ".." || strings.HasPrefix(resolved, ".."+string(filepath.Separator)) {
				return fmt.Errorf("%w: snapshot symlink escapes source: %s", ErrInvalid, path)
			}
			return dst.Symlink(target, path)
		case info.Mode().IsRegular():
			return copySnapshotFile(src, dst, path)
		default:
			return fmt.Errorf("%w: unsupported source entry: %s", ErrInvalid, path)
		}
	})
}

func copySnapshotFile(src, dst *os.Root, path string) error {
	in, err := src.Open(path)
	if err != nil {
		return err
	}
	defer in.Close()
	before, err := in.Stat()
	if err != nil {
		return err
	}
	if !before.Mode().IsRegular() {
		return ErrIdentityChanged
	}
	out, err := dst.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600|before.Mode().Perm()&0o100)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	closeErr := out.Close()
	after, err := in.Stat()
	if err != nil {
		return errors.Join(copyErr, closeErr, err)
	}
	if after.Size() != before.Size() || !after.ModTime().Equal(before.ModTime()) {
		return errors.Join(copyErr, closeErr, ErrIdentityChanged)
	}
	return errors.Join(copyErr, closeErr)
}
