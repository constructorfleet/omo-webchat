//go:build linux

package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"golang.org/x/sys/unix"
)

// Rootless Podman maps each account's containers onto subordinate IDs. A
// fresh container re-creates every account, so a first-come allocation would
// hand a user a different range and orphan their image storage. Ranges are
// therefore derived from the UID: uid*65536, one block per account. The
// image sets SUB_UID_COUNT 0 so useradd allocates nothing itself.
const subIDCount = 65536

// subIDRange is the account's fixed range. Managed UIDs must stay below
// 65535 so the ranges fit in 32 bits and never cover a managed UID.
func (s *Server) subIDRange(uid int) (string, bool) {
	if s.cfg.UIDMax >= subIDCount-1 {
		return "", false
	}
	start := uid * subIDCount
	return fmt.Sprintf("%d-%d", start, start+subIDCount-1), true
}

// ensureSubIDs adds the account's fixed subuid and subgid ranges when missing.
func (s *Server) ensureSubIDs(ctx context.Context, username string, uid int) error {
	span, ok := s.subIDRange(uid)
	if !ok {
		return nil
	}
	entry := fmt.Sprintf("%s:%d:%d", username, uid*subIDCount, subIDCount)
	var args []string
	for _, file := range []struct{ name, flag string }{{"subuid", "--add-subuids"}, {"subgid", "--add-subgids"}} {
		present, err := hasSubIDEntry(filepath.Join(s.subIDDir, file.name), entry)
		if err != nil {
			return err
		}
		if !present {
			args = append(args, file.flag, span)
		}
	}
	if len(args) == 0 {
		return nil
	}
	_, err := s.run.Run(ctx, command{Path: s.tools.usermod, Args: append(args, username)})
	return err
}

func hasSubIDEntry(path, entry string) (bool, error) {
	file, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read %s: %w", path, err)
	}
	defer file.Close()
	lines := bufio.NewScanner(file)
	for lines.Scan() {
		if strings.TrimSpace(lines.Text()) == entry {
			return true, nil
		}
	}
	return false, lines.Err()
}

// ensureRuntimeDir gives the engine a private XDG_RUNTIME_DIR under
// runtimeRoot, or "" when that root is absent. The entrypoint empties
// runtimeRoot at boot, so stale Podman state never outlives a restart.
func (s *Server) ensureRuntimeDir(uid, gid int) (string, error) {
	if s.runtimeRoot == "" {
		return "", nil
	}
	rootFD, err := openTrustedDir(s.runtimeRoot)
	if errors.Is(err, unix.ENOENT) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	defer unix.Close(rootFD)
	name := strconv.Itoa(uid)
	if err := unix.Mkdirat(rootFD, name, 0o700); err != nil && !errors.Is(err, unix.EEXIST) {
		return "", fmt.Errorf("create runtime dir: %w", err)
	}
	dirFD, err := openBeneath(rootFD, name, unix.O_RDONLY|unix.O_DIRECTORY)
	if err != nil {
		return "", err
	}
	defer unix.Close(dirFD)
	if err := unix.Fchown(dirFD, uid, gid); err != nil {
		return "", fmt.Errorf("chown runtime dir: %w", err)
	}
	if err := unix.Fchmod(dirFD, 0o700); err != nil {
		return "", fmt.Errorf("chmod runtime dir: %w", err)
	}
	return filepath.Join(s.runtimeRoot, name), nil
}

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.Mode().IsRegular()
}
