package api

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/atomicfile"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

type projectHookRuntimeConfig struct {
	Version      int                        `json:"version"`
	ProjectRoot  string                     `json:"projectRoot"`
	EnabledHooks []string                   `json:"enabledHooks"`
	Options      map[string]json.RawMessage `json:"options,omitempty"`
}

func projectHookRuntimeConfigPath(agentDir, projectRoot string) (string, error) {
	root, err := filepath.Abs(projectRoot)
	if err != nil {
		return "", fmt.Errorf("resolve project hook root: %w", err)
	}
	root = filepath.Clean(root)
	hash := sha256.Sum256([]byte(root))
	return filepath.Join(agentDir, "webchat-project-hooks-"+hex.EncodeToString(hash[:])+".json"), nil
}

func (s *Server) writeProjectHookRuntimeConfig(ctx context.Context, ws cursorstore.Workspace) error {
	ctx, cancel := context.WithTimeout(ctx, projecthooks.Timeout)
	defer cancel()
	var agentDir, username string
	if s.cfg != nil && s.cfg.MultiUser {
		account, err := s.projectOwnerAccount(ws.ID)
		if err != nil {
			return err
		}
		username = account.Username
		agentDir = filepath.Join(account.Home, ".omo", "agent")
	} else {
		agentDir = omorpc.CodingAgentDir()
	}
	path, err := projectHookRuntimeConfigPath(agentDir, ws.Path)
	if err != nil {
		return err
	}
	projectRoot, err := filepath.Abs(ws.Path)
	if err != nil {
		return fmt.Errorf("resolve project hook root: %w", err)
	}
	config := projectHookRuntimeConfig{
		Version:      1,
		ProjectRoot:  filepath.Clean(projectRoot),
		EnabledHooks: s.cursors.ProjectHooks(ws.ID),
		Options:      s.cursors.ProjectHookOptions(ws.ID),
	}
	content, err := json.Marshal(config)
	if err != nil {
		return fmt.Errorf("encode project hook runtime config: %w", err)
	}
	if s.cfg != nil && s.cfg.MultiUser {
		if s.supervisor == nil {
			return fmt.Errorf("project hook runtime writer is unavailable")
		}
		return s.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
			Username: username, Path: path, Mode: 0o600,
			ContentBase64: base64.StdEncoding.EncodeToString(content),
		})
	}
	if err := os.MkdirAll(agentDir, 0o700); err != nil {
		return fmt.Errorf("create coding-agent directory: %w", err)
	}
	if err := atomicfile.WriteBytes(path, content, 0o600); err != nil {
		return fmt.Errorf("write project hook runtime config: %w", err)
	}
	return nil
}
