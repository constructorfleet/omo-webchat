//go:build linux

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestRunGiteaAuthLogsInWithRegularManagedKeyAndParsesStatus(t *testing.T) {
	homesDir := t.TempDir()
	username := "omo-u-abcdefghij"
	home := filepath.Join(homesDir, username)
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".ssh", "id_ed25519"), []byte("private"), 0o600); err != nil {
		t.Fatal(err)
	}
	gt := filepath.Join(t.TempDir(), "gt")
	script := `#!/bin/sh
printf '%s\n' "$*" >> "$0.args"
case "$*" in
  *"auth status"*) printf '%s\n' '[{"host":"https://gitea.example.com","user":"alice","active":true,"method":"httpsign","credential_available":true}]' ;;
esac
`
	if err := os.WriteFile(gt, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	homeFD := openDirFD(t, home)
	result, err := runGiteaAuth(homeFD, workerRequest{
		HomesDir: homesDir, Username: username, GTPath: gt,
		Action: string(privproto.GiteaAuthLoginSSH), Host: "https://gitea.example.com",
		Path: ".ssh/id_ed25519",
	})
	if err != nil {
		t.Fatal(err)
	}
	auth, ok := result.(privproto.GiteaAuthResult)
	if !ok || len(auth.Accounts) != 1 || auth.Accounts[0].User != "alice" || !auth.Accounts[0].Available {
		t.Fatalf("Gitea auth result = %#v", result)
	}
	if _, err := runGiteaAuth(homeFD, workerRequest{
		HomesDir: homesDir, Username: username, GTPath: gt,
		Action: string(privproto.GiteaAuthLogout), Host: "https://gitea.example.com", User: "alice",
	}); err != nil {
		t.Fatal(err)
	}
	rawArgs, err := os.ReadFile(gt + ".args")
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(rawArgs)), "\n")
	want := []string{
		"--no-input --yes auth login --host https://gitea.example.com --ssh-key " + filepath.Join(home, ".ssh", "id_ed25519"),
		"--no-input auth status --json host,user,active,method,credential_available",
		"--no-input --yes auth logout --host https://gitea.example.com -- alice",
		"--no-input auth status --json host,user,active,method,credential_available",
	}
	if strings.Join(lines, "\n") != strings.Join(want, "\n") {
		t.Fatalf("gt arguments = %#v, want %#v", lines, want)
	}
}

func TestRunGiteaAuthRejectsSymlinkedManagedKey(t *testing.T) {
	home := t.TempDir()
	if err := os.Mkdir(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(t.TempDir(), "outside")
	if err := os.WriteFile(target, []byte("private"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(target, filepath.Join(home, ".ssh", "id_ed25519")); err != nil {
		t.Fatal(err)
	}
	homeFD := openDirFD(t, home)
	if _, err := runGiteaAuth(homeFD, workerRequest{
		HomesDir: filepath.Dir(home), Username: filepath.Base(home), GTPath: "/bin/false",
		Action: string(privproto.GiteaAuthLoginSSH), Host: "https://gitea.example.com",
		Path: ".ssh/id_ed25519",
	}); err == nil {
		t.Fatal("symlinked SSH key unexpectedly accepted")
	}
}
