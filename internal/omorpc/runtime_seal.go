package omorpc

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const runtimeSealBudget = 6 * time.Second

// verify hashes every payload file on every admission. No timestamp, environment
// marker or cached success can exempt a dependency from the seal.
func (r *RuntimeContract) verify(ctx context.Context) error {
	bounded, stop := context.WithTimeout(ctx, runtimeSealBudget)
	defer stop()
	ctx = bounded
	if r.manifestDigest != "" {
		if err := checkRuntimeDigest(filepath.Join(r.root, "engine-manifest.json"), r.manifestDigest); err != nil {
			return &ErrRuntimeContract{Reason: "manifest_drift", Path: r.root, Cause: err}
		}
	}
	work, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	jobs := make(chan func() error)
	var workers sync.WaitGroup
	for range 16 {
		workers.Go(func() {
			for job := range jobs {
				if err := job(); err != nil {
					cancel(err)
				}
			}
		})
	}
	seen := 0
	walkErr := filepath.WalkDir(r.root, func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := work.Err(); err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		name, err := filepath.Rel(r.root, path)
		if err != nil {
			return err
		}
		name = filepath.ToSlash(name)
		if name == "engine-manifest.json" {
			return nil
		}
		expected, ok := r.files[name]
		if !ok {
			return fmt.Errorf("unsealed payload entry %s", name)
		}
		seen++
		job := func() error {
			info, err := os.Lstat(path)
			if err != nil {
				return err
			}
			if expected.Link != "" {
				if info.Mode()&os.ModeSymlink == 0 {
					return fmt.Errorf("changed link %s", name)
				}
				link, err := os.Readlink(path)
				if err != nil {
					return err
				}
				if link != expected.Link {
					return fmt.Errorf("changed link destination %s", name)
				}
				destination, err := filepath.EvalSymlinks(path)
				if err != nil {
					return err
				}
				rel, err := filepath.Rel(r.root, destination)
				if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
					return fmt.Errorf("external link %s", name)
				}
				return nil
			}
			if !info.Mode().IsRegular() || uint32(info.Mode().Perm()) != expected.Mode {
				return fmt.Errorf("payload type/mode drift %s", name)
			}
			return checkRuntimeDigest(path, expected.SHA256)
		}
		select {
		case jobs <- job:
			return nil
		case <-work.Done():
			return context.Cause(work)
		}
	})
	close(jobs)
	workers.Wait()
	if err := errors.Join(walkErr, context.Cause(work)); err != nil {
		return &ErrRuntimeContract{Reason: "sealed_payload_drift", Path: r.root, Cause: err}
	}
	if seen != len(r.files) {
		return &ErrRuntimeContract{Reason: "sealed_payload_missing", Path: r.root}
	}
	return nil
}

func checkRuntimeDigest(path, expected string) error {
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	hash := sha256.New()
	if _, err := io.Copy(hash, file); err != nil {
		return err
	}
	if hex.EncodeToString(hash.Sum(nil)) != expected {
		return fmt.Errorf("digest mismatch %s", path)
	}
	return nil
}
