package nativeconfig

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"path/filepath"
)

const MaxBytes = 1 << 20

var (
	ErrInvalid  = errors.New("native config invalid")
	ErrTooLarge = errors.New("native config too large")
)

// File is where omo reads a native config kind, relative to a home or project
// root: MCP servers from .omo/agent/mcp.json, language servers from
// .omo/lsp-client.json.
func File(kind string) (dir, name string, err error) {
	switch kind {
	case "mcp":
		return filepath.Join(".omo", "agent"), "mcp.json", nil
	case "lsp":
		return ".omo", "lsp-client.json", nil
	default:
		return "", "", ErrInvalid
	}
}

// Validate checks native MCP and LSP JSON documents at the API boundary.
// Project LSP entries are restricted to builtins by the installed plugin, and
// command/env are rejected rather than relying on its ignored-field behavior.
func Validate(kind string, project bool, content []byte) error {
	if len(content) > MaxBytes {
		return ErrTooLarge
	}
	decoder := json.NewDecoder(bytes.NewReader(content))
	decoder.DisallowUnknownFields()
	var value map[string]json.RawMessage
	if err := decoder.Decode(&value); err != nil || value == nil {
		return fmt.Errorf("%w: expected JSON object", ErrInvalid)
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		return fmt.Errorf("%w: trailing JSON", ErrInvalid)
	}
	switch kind {
	case "mcp":
		return validateMCP(value)
	case "lsp":
		return validateLSP(value, project)
	default:
		return ErrInvalid
	}
}

func validateMCP(root map[string]json.RawMessage) error {
	var servers map[string]map[string]json.RawMessage
	if raw, ok := root["mcpServers"]; ok {
		if err := json.Unmarshal(raw, &servers); err != nil || servers == nil {
			return fmt.Errorf("%w: mcpServers must be an object", ErrInvalid)
		}
	}
	allowed := map[string]bool{"type": true, "url": true, "command": true, "args": true, "env": true, "cwd": true, "headers": true, "auth": true, "bearerTokenEnv": true, "oauth": true, "enabled": true, "lifecycle": true, "idleTimeoutMin": true, "requestTimeoutMs": true, "connectTimeoutMs": true, "startupTimeoutMs": true, "includeTools": true, "excludeTools": true, "directTools": true, "exposure": true, "logLevel": true}
	for name, server := range servers {
		if name == "" {
			return fmt.Errorf("%w: empty MCP server name", ErrInvalid)
		}
		if server == nil {
			return fmt.Errorf("%w: MCP server must be an object", ErrInvalid)
		}
		for key, raw := range server {
			if !allowed[key] {
				return fmt.Errorf("%w: unknown MCP server field %q", ErrInvalid, key)
			}
			if err := validateMCPField(key, raw); err != nil {
				return err
			}
		}
		var endpoint struct {
			Type    string `json:"type"`
			URL     string `json:"url"`
			Command string `json:"command"`
		}
		if err := json.Unmarshal(mustMarshal(server), &endpoint); err != nil {
			return fmt.Errorf("%w: invalid server", ErrInvalid)
		}
		if endpoint.Type != "" && endpoint.Type != "stdio" && endpoint.Type != "http" {
			return fmt.Errorf("%w: invalid transport", ErrInvalid)
		}
		if endpoint.Type == "http" && endpoint.URL == "" {
			return fmt.Errorf("%w: HTTP server needs url", ErrInvalid)
		}
		if endpoint.Type == "stdio" && endpoint.Command == "" {
			return fmt.Errorf("%w: stdio server needs command", ErrInvalid)
		}
	}
	return nil
}

func validateMCPField(key string, raw json.RawMessage) error {
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return fmt.Errorf("%w: MCP field %q cannot be null", ErrInvalid, key)
	}
	invalid := func() error { return fmt.Errorf("%w: invalid MCP field %q", ErrInvalid, key) }
	switch key {
	case "type", "url", "command", "cwd", "bearerTokenEnv", "exposure", "logLevel":
		var value string
		if json.Unmarshal(raw, &value) != nil {
			return invalid()
		}
	case "args", "includeTools", "excludeTools", "directTools":
		var value []string
		if json.Unmarshal(raw, &value) != nil || value == nil {
			return invalid()
		}
	case "env", "headers":
		var value map[string]string
		if json.Unmarshal(raw, &value) != nil || value == nil {
			return invalid()
		}
	case "auth", "oauth", "lifecycle":
		var value map[string]json.RawMessage
		if json.Unmarshal(raw, &value) != nil || value == nil {
			return invalid()
		}
	case "enabled":
		var value bool
		if json.Unmarshal(raw, &value) != nil {
			return invalid()
		}
	case "idleTimeoutMin", "requestTimeoutMs", "connectTimeoutMs", "startupTimeoutMs":
		var value json.Number
		if json.Unmarshal(raw, &value) != nil || value == "" {
			return invalid()
		}
	}
	return nil
}

func validateLSP(root map[string]json.RawMessage, project bool) error {
	for key := range root {
		if key != "lsp" {
			return fmt.Errorf("%w: unknown LSP field %q", ErrInvalid, key)
		}
	}
	var config struct {
		LSP map[string]map[string]json.RawMessage `json:"lsp"`
	}
	if err := json.Unmarshal(mustMarshal(root), &config); err != nil {
		return fmt.Errorf("%w: invalid lsp config", ErrInvalid)
	}
	if raw, exists := root["lsp"]; exists && (bytes.Equal(bytes.TrimSpace(raw), []byte("null")) || config.LSP == nil) {
		return fmt.Errorf("%w: lsp must be an object", ErrInvalid)
	}
	for id, entry := range config.LSP {
		if id == "" {
			return fmt.Errorf("%w: empty LSP server id", ErrInvalid)
		}
		if entry == nil {
			return fmt.Errorf("%w: LSP server must be an object", ErrInvalid)
		}
		for key, raw := range entry {
			if project && (key == "command" || key == "env") {
				return fmt.Errorf("%w: project LSP %s is forbidden", ErrInvalid, key)
			}
			switch key {
			case "disabled":
				var v bool
				if json.Unmarshal(raw, &v) != nil {
					return fmt.Errorf("%w: disabled must be boolean", ErrInvalid)
				}
			case "command", "extensions":
				var v []string
				if json.Unmarshal(raw, &v) != nil {
					return fmt.Errorf("%w: %s must be a string array", ErrInvalid, key)
				}
			case "priority":
				var v float64
				if json.Unmarshal(raw, &v) != nil {
					return fmt.Errorf("%w: priority must be numeric", ErrInvalid)
				}
			case "env":
				var v map[string]string
				if json.Unmarshal(raw, &v) != nil {
					return fmt.Errorf("%w: env must contain strings", ErrInvalid)
				}
			case "initialization":
				var v map[string]json.RawMessage
				if json.Unmarshal(raw, &v) != nil || v == nil {
					return fmt.Errorf("%w: initialization must be an object", ErrInvalid)
				}
			default:
				return fmt.Errorf("%w: unknown LSP server field %q", ErrInvalid, key)
			}
		}
	}
	return nil
}

func mustMarshal(value any) []byte { data, _ := json.Marshal(value); return data }

// MergeMCP composes administrator defaults first and user declarations second;
// the result is emitted as native mcp.json for Senpi's normal precedence layer.
func MergeMCP(global, user []byte) ([]byte, error) {
	var base, override map[string]json.RawMessage
	if len(global) != 0 {
		if err := json.Unmarshal(global, &base); err != nil {
			return nil, err
		}
	}
	if len(user) != 0 {
		if err := json.Unmarshal(user, &override); err != nil {
			return nil, err
		}
	}
	if base == nil {
		base = make(map[string]json.RawMessage)
	}
	var globalServers, userServers map[string]json.RawMessage
	if raw := base["mcpServers"]; len(raw) != 0 {
		if err := json.Unmarshal(raw, &globalServers); err != nil {
			return nil, err
		}
	}
	if raw := override["mcpServers"]; len(raw) != 0 {
		if err := json.Unmarshal(raw, &userServers); err != nil {
			return nil, err
		}
	}
	if globalServers == nil {
		globalServers = make(map[string]json.RawMessage)
	}
	for key, value := range userServers {
		globalServers[key] = value
	}
	encoded, err := json.Marshal(globalServers)
	if err != nil {
		return nil, err
	}
	base["mcpServers"] = encoded
	for key, value := range override {
		if key != "mcpServers" {
			base[key] = value
		}
	}
	return json.MarshalIndent(base, "", "  ")
}
