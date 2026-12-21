package projecthooks

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const (
	maxVectorIndexArguments   = 64
	maxVectorIndexArgBytes    = 2048
	maxVectorIndexTimeout     = 2 * time.Minute
	defaultVectorIndexTimeout = 30 * time.Second
)

type SessionCommandConfig struct {
	Command   string   `json:"command"`
	Args      []string `json:"args"`
	TimeoutMs int      `json:"timeoutMs,omitempty"`
}

type VectorIndexCleanupConfig = SessionCommandConfig

func ValidSessionCommandConfig(config SessionCommandConfig) bool {
	if len(config.Command) == 0 || len(config.Command) > 80 {
		return false
	}
	for _, char := range config.Command {
		if !(char >= 'a' && char <= 'z' || char >= 'A' && char <= 'Z' ||
			char >= '0' && char <= '9' || char == '.' || char == '_' || char == '+' || char == '-') {
			return false
		}
	}
	if len(config.Args) == 0 || len(config.Args) > maxVectorIndexArguments ||
		config.TimeoutMs != 0 && (config.TimeoutMs < 1000 || time.Duration(config.TimeoutMs)*time.Millisecond > maxVectorIndexTimeout) {
		return false
	}
	sessionArgument := false
	for _, argument := range config.Args {
		if len(argument) > maxVectorIndexArgBytes || strings.ContainsRune(argument, '\x00') {
			return false
		}
		sessionArgument = sessionArgument || strings.Contains(argument, "{sessionId}")
	}
	return sessionArgument
}

func ValidVectorIndexCleanupConfig(config VectorIndexCleanupConfig) bool {
	return ValidSessionCommandConfig(config)
}

func CleanupVectorIndex(ctx context.Context, projectPath, sessionID string, config VectorIndexCleanupConfig) error {
	return runSessionScopedCommand(ctx, projectPath, sessionID, "vector index", config)
}

func CleanupSessionContainers(ctx context.Context, projectPath, sessionID string, config SessionCommandConfig) error {
	if config.Command == "" && len(config.Args) == 0 && config.TimeoutMs == 0 {
		return nil
	}
	return runSessionScopedCommand(ctx, projectPath, sessionID, "session container", config)
}

// RevokeSessionCredentials delegates only the configured temporary,
// session-scoped revocation. Shared provider keys are not session credentials.
func RevokeSessionCredentials(ctx context.Context, projectPath, sessionID string, config SessionCommandConfig) error {
	return runSessionScopedCommand(ctx, projectPath, sessionID, "temporary credential", config)
}

func runSessionScopedCommand(ctx context.Context, projectPath, sessionID, resource string, config SessionCommandConfig) error {
	if !ValidWorktreeID(sessionID) {
		return ErrInvalidWorktreeID
	}
	if !ValidSessionCommandConfig(config) {
		return fmt.Errorf("invalid %s cleanup configuration", resource)
	}
	projectRoot, err := filepath.Abs(projectPath)
	if err != nil {
		return fmt.Errorf("resolve project root for %s cleanup: %w", resource, err)
	}
	projectRoot, err = filepath.EvalSymlinks(projectRoot)
	if err != nil {
		return fmt.Errorf("resolve project root for %s cleanup: %w", resource, err)
	}
	info, err := os.Stat(projectRoot)
	if err != nil {
		return fmt.Errorf("inspect project root for %s cleanup: %w", resource, err)
	}
	if !info.IsDir() {
		return fmt.Errorf("%s cleanup project root is not a directory", resource)
	}
	timeout := defaultVectorIndexTimeout
	if config.TimeoutMs > 0 {
		timeout = time.Duration(config.TimeoutMs) * time.Millisecond
	}
	commandContext, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	args := make([]string, len(config.Args))
	for index, argument := range config.Args {
		args[index] = strings.ReplaceAll(argument, "{sessionId}", sessionID)
		args[index] = strings.ReplaceAll(args[index], "{projectPath}", projectRoot)
	}
	command := exec.CommandContext(commandContext, config.Command, args...)
	command.Dir = projectRoot
	command.Env = sessionCommandEnvironment(projectRoot, sessionID)
	command.Stdin = nil
	command.Stdout = io.Discard
	command.Stderr = io.Discard
	if err := command.Run(); err != nil {
		if commandContext.Err() != nil {
			return fmt.Errorf("%s cleanup command timed out or was cancelled: %w", resource, commandContext.Err())
		}
		return fmt.Errorf("%s cleanup command failed", resource)
	}
	return nil
}

func sessionCommandEnvironment(projectRoot, sessionID string) []string {
	values := make(map[string]string)
	for _, name := range []string{
		"PATH", "HOME", "USERPROFILE", "TMPDIR", "TMP", "TEMP", "SystemRoot", "WINDIR", "PATHEXT", "LANG", "LC_ALL",
	} {
		if value, ok := os.LookupEnv(name); ok {
			values[name] = value
		}
	}
	values["OMO_WEBCHAT_PROJECT_ROOT"] = projectRoot
	values["OMO_WEBCHAT_SESSION_ID"] = sessionID
	result := make([]string, 0, len(values))
	for _, name := range []string{
		"HOME", "LANG", "LC_ALL", "PATH", "PATHEXT", "SystemRoot", "TEMP", "TMP", "TMPDIR", "USERPROFILE", "WINDIR",
		"OMO_WEBCHAT_PROJECT_ROOT", "OMO_WEBCHAT_SESSION_ID",
	} {
		if value, ok := values[name]; ok {
			result = append(result, name+"="+value)
		}
	}
	return result
}
