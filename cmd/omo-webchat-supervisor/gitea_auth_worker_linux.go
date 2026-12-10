//go:build linux

package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

func runGiteaAuth(homeFD int, req workerRequest) (any, error) {
	home := filepath.Join(req.HomesDir, req.Username)
	switch privproto.GiteaAuthAction(req.Action) {
	case privproto.GiteaAuthLoginSSH:
		if err := requireRegularBeneath(homeFD, req.Path); err != nil {
			return nil, err
		}
		keyPath := filepath.Join(home, filepath.FromSlash(req.Path))
		if _, err := runGT(req.GTPath, home, "--no-input", "--yes", "auth", "login",
			"--host", req.Host, "--ssh-key", keyPath); err != nil {
			return nil, err
		}
		return giteaAuthStatus(req.GTPath, home)
	case privproto.GiteaAuthStatus:
		return giteaAuthStatus(req.GTPath, home)
	case privproto.GiteaAuthLogout:
		if _, err := runGT(req.GTPath, home, "--no-input", "--yes", "auth", "logout",
			"--host", req.Host, "--", req.User); err != nil {
			return nil, err
		}
		return giteaAuthStatus(req.GTPath, home)
	default:
		return nil, fmt.Errorf("%w: Gitea authentication action %q", privproto.ErrRejected, req.Action)
	}
}

func requireRegularBeneath(homeFD int, path string) error {
	fd, err := openBeneath(homeFD, path, unix.O_RDONLY|unix.O_NONBLOCK)
	if err != nil {
		return err
	}
	defer unix.Close(fd)
	var stat unix.Stat_t
	if err := unix.Fstat(fd, &stat); err != nil {
		return err
	}
	if stat.Mode&unix.S_IFMT != unix.S_IFREG {
		return fmt.Errorf("%w: SSH key is not a regular file", privproto.ErrRejected)
	}
	return nil
}

func giteaAuthStatus(gtPath, home string) (privproto.GiteaAuthResult, error) {
	output, err := runGT(gtPath, home, "--no-input", "auth", "status",
		"--json", "host,user,active,method,credential_available")
	if err != nil {
		return privproto.GiteaAuthResult{}, err
	}
	var rows []struct {
		Host      string `json:"host"`
		User      string `json:"user"`
		Active    bool   `json:"active"`
		Method    string `json:"method"`
		Available bool   `json:"credential_available"`
	}
	if err := json.Unmarshal(output, &rows); err != nil {
		return privproto.GiteaAuthResult{}, fmt.Errorf("decode gt auth status: %w", err)
	}
	accounts := make([]privproto.GiteaAuthAccount, 0, len(rows))
	for _, row := range rows {
		if row.Method == "ssh" || row.Method == "httpsign" {
			accounts = append(accounts, privproto.GiteaAuthAccount{
				Host: row.Host, User: row.User, Active: row.Active,
				Method: row.Method, Available: row.Available,
			})
		}
	}
	return privproto.GiteaAuthResult{Accounts: accounts}, nil
}

func runGT(gtPath, home string, args ...string) ([]byte, error) {
	cmd := exec.Command(gtPath, args...)
	cmd.Dir = home
	cmd.Env = []string{
		"HOME=" + home,
		"PATH=/usr/local/bin:/usr/bin:/bin",
		"LANG=C.UTF-8",
		"NO_COLOR=1",
		"GITEA_CLI_NO_UPDATE_NOTIFIER=1",
	}
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &limitedBuffer{buf: &stdout, limit: 1 << 20}
	cmd.Stderr = &limitedBuffer{buf: &stderr, limit: 64 << 10}
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = strings.TrimSpace(stdout.String())
		}
		return nil, fmt.Errorf("gt authentication command: %w: %s", err, detail)
	}
	return stdout.Bytes(), nil
}
