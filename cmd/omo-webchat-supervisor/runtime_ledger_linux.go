//go:build linux

package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/unix"
)

func (s *Server) runtimeLedger(ctx context.Context) (*os.File, error) {
	fd, err := openTrustedDir(s.cfg.StateDir)
	if err != nil {
		return nil, err
	}
	state := fileFromFD(fd, s.cfg.StateDir)
	defer state.Close()
	omo, err := openRuntimeParent(state, ".omo")
	if err != nil {
		return nil, err
	}
	defer omo.Close()
	created := true
	if err := unix.Mkdirat(int(omo.Fd()), "webchat-runtime", 0o700); err != nil {
		if !errors.Is(err, unix.EEXIST) {
			return nil, err
		}
		created = false
	}
	ledgerFD, err := openBeneath(int(omo.Fd()), "webchat-runtime", unix.O_RDONLY|unix.O_DIRECTORY)
	if err != nil {
		return nil, err
	}
	ledger := fileFromFD(ledgerFD, filepath.Join(omo.Name(), "webchat-runtime"))
	if created {
		if err := s.privateDirectoryACL(ctx, ledger, runtimeDirectory{UID: os.Geteuid(), GID: os.Getegid(), Mode: 0o700}); err != nil {
			ledger.Close()
			return nil, err
		}
	}
	var stat unix.Stat_t
	if err := unix.Fstat(ledgerFD, &stat); err != nil {
		ledger.Close()
		return nil, err
	}
	if int(stat.Uid) != os.Geteuid() || stat.Mode&0o7777 != 0o700 {
		ledger.Close()
		return nil, reject("unsafe runtime ledger")
	}
	if err := s.checkPrivateDirectoryACL(ctx, ledger, 0o700); err != nil {
		ledger.Close()
		return nil, err
	}
	return ledger, nil
}

func (p runtimeProvisioner) record(spec runtimeDirectory, created bool) error {
	name := fmt.Sprintf("%x.json", sha256.Sum256([]byte(spec.Path)))
	data, err := json.Marshal(spec)
	if err != nil {
		return err
	}
	if created {
		fd, err := createBeneath(int(p.ledger.Fd()), name, unix.O_WRONLY, 0o600)
		if err != nil {
			return fmt.Errorf("register runtime inode: %w", err)
		}
		file := fileFromFD(fd, name)
		defer file.Close()
		if _, err := file.Write(data); err != nil {
			return err
		}
		return errors.Join(file.Sync(), p.ledger.Sync())
	}
	fd, err := openBeneath(int(p.ledger.Fd()), name, unix.O_RDONLY)
	if err != nil {
		return reject("unregistered runtime directory %s: %v", spec.Path, err)
	}
	file := fileFromFD(fd, name)
	defer file.Close()
	prior, err := io.ReadAll(io.LimitReader(file, 4096))
	if err != nil {
		return err
	}
	if !bytes.Equal(data, prior) {
		return reject("runtime inode/account-generation collision: %s", spec.Path)
	}
	return nil
}

func (p runtimeProvisioner) unregisterTree(prefix string, uid, gid int) error {
	if !filepath.IsAbs(prefix) || filepath.Clean(prefix) != prefix {
		return reject("invalid runtime ledger prefix")
	}
	names, err := readDirNames(int(p.ledger.Fd()))
	if err != nil {
		return err
	}
	removed := false
	for _, name := range names {
		fd, err := openBeneath(int(p.ledger.Fd()), name, unix.O_RDONLY|unix.O_NONBLOCK)
		if err != nil {
			return err
		}
		file := fileFromFD(fd, name)
		raw, readErr := io.ReadAll(io.LimitReader(file, 4097))
		closeErr := file.Close()
		if err := errors.Join(readErr, closeErr); err != nil {
			return err
		}
		if len(raw) > 4096 {
			return reject("runtime ledger record exceeds limit")
		}
		var record runtimeDirectory
		if err := json.Unmarshal(raw, &record); err != nil {
			return fmt.Errorf("runtime ledger record %s: %w", name, err)
		}
		if record.Path != prefix && !strings.HasPrefix(record.Path, prefix+string(filepath.Separator)) {
			continue
		}
		if record.UID != uid || record.GID != gid || name != fmt.Sprintf("%x.json", sha256.Sum256([]byte(record.Path))) {
			return reject("runtime ledger identity changed: %s", record.Path)
		}
		if err := unix.Unlinkat(int(p.ledger.Fd()), name, 0); err != nil {
			return fmt.Errorf("unregister runtime directory %s: %w", record.Path, err)
		}
		removed = true
	}
	if removed {
		return p.ledger.Sync()
	}
	return nil
}
