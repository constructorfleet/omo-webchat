package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// clearStaleSessionClaims removes the session-file claims an earlier engine
// left for this engine's socket. omo publishes one claim per open session under
// <agentDir>/rpc-host-daemon/<endpoint>/reservations and refuses to open that
// file (session_path_in_use) while the recorded pid still looks alive. Pids
// restart with every container, so a claim from a killed engine can name a live
// thread of its successor and block the session for as long as that runs.
//
// It runs as the user right before the engine execs. The supervisor runs at
// most one engine per user and this one has not started, so no live process
// holds a claim on this socket.
func clearStaleSessionClaims(agentDir string) error {
	socket := filepath.Join(agentDir, "rpc", "rpc.sock")
	root := filepath.Join(agentDir, "rpc-host-daemon")
	endpoints, err := os.ReadDir(root)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("list engine endpoints: %w", err)
	}
	for _, endpoint := range endpoints {
		dir := filepath.Join(root, endpoint.Name())
		if !endpoint.IsDir() || endpointSocket(dir) != socket {
			continue
		}
		reservations := filepath.Join(dir, "reservations")
		claims, err := os.ReadDir(reservations)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return fmt.Errorf("list session claims: %w", err)
		}
		for _, claim := range claims {
			if !claim.Type().IsRegular() || !strings.HasSuffix(claim.Name(), ".json") {
				continue
			}
			if err := os.Remove(filepath.Join(reservations, claim.Name())); err != nil && !errors.Is(err, fs.ErrNotExist) {
				return fmt.Errorf("remove stale session claim: %w", err)
			}
		}
	}
	return nil
}

// endpointSocket is the socket an omo daemon directory serves, or "" when its
// endpoint.json is missing or unreadable: such a directory is not provably
// this engine's, so its claims are left alone.
func endpointSocket(dir string) string {
	data, err := os.ReadFile(filepath.Join(dir, "endpoint.json"))
	if err != nil {
		return ""
	}
	var endpoint struct {
		Socket string `json:"socket"`
	}
	if json.Unmarshal(data, &endpoint) != nil || endpoint.Socket == "" {
		return ""
	}
	return filepath.Clean(endpoint.Socket)
}
