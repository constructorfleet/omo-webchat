//go:build linux

package main

import (
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestApprovedEngineHelperKeepsCredentialFixture(t *testing.T) {
	// Given: the established synthetic engine is exactly this test executable.
	report := filepath.Join(t.TempDir(), "report.json")
	agentDir := filepath.Join(t.TempDir(), ".omo", "agent")
	if err := os.MkdirAll(agentDir, 0o700); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(testHelperExe, roleApprovedEngineExec, agentDir, testHelperExe, "--mode", "rpc", "--multi-session")
	cmd.Env = append(os.Environ(), "OMO_TEST_ENGINE=env", "OMO_TEST_REPORT="+report)
	// When: the new production engine role traverses the self-exec test seam.
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("helper fixture: %v: %s", err, output)
	}
	// Then: it still applies the real resource limits and preserves identity.
	raw, err := os.ReadFile(report)
	if err != nil {
		t.Fatal(err)
	}
	var result struct {
		UID    int    `json:"uid"`
		Nofile uint64 `json:"nofile"`
		Nproc  uint64 `json:"nproc"`
	}
	if err := json.Unmarshal(raw, &result); err != nil {
		t.Fatal(err)
	}
	if result.UID != os.Getuid() || result.Nofile != engineNofile || result.Nproc != engineNproc {
		t.Fatalf("wrong helper identity/limits: %+v", result)
	}
}

func TestApprovedEngineHelperRefusesCustomLauncher(t *testing.T) {
	// Given: a non-self executable pretending to identify an engine installation.
	root := t.TempDir()
	marker := filepath.Join(root, "invoked")
	agentDir := filepath.Join(root, "agent")
	if err := os.MkdirAll(agentDir, 0o700); err != nil {
		t.Fatal(err)
	}
	launcher := filepath.Join(root, "custom")
	if err := os.WriteFile(launcher, []byte("#!/bin/sh\n# entry: /fake/bin/omo.js\ntouch '"+marker+"'\n"), 0o700); err != nil {
		t.Fatal(err)
	}
	// When: the actual helper dispatch attempts an approved engine launch.
	cmd := exec.Command(testHelperExe, roleApprovedEngineExec, agentDir, launcher, "--mode", "rpc")
	output, err := cmd.CombinedOutput()
	// Then: the refusal is surfaced before the executable/installer can run.
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 2 {
		t.Fatalf("custom helper launch: %v: %s", err, output)
	}
	if _, err := os.Stat(marker); !os.IsNotExist(err) {
		t.Fatalf("custom launcher ran: %v", err)
	}
}
