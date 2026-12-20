package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

const projectHooksConfigPath = ".senpi/hooks.json"

var (
	errInvalidProjectHooksConfig  = errors.New("invalid native OmO hooks config")
	errProjectHooksConfigTooLarge = errors.New("native OmO hooks config is too large")
)

type webchatHookSelection struct {
	Version      int      `json:"version"`
	EnabledHooks []string `json:"enabledHooks"`
}

type projectHookSelectionUpdate struct {
	Workspace cursorstore.Workspace
	Previous  []string
	Selected  []string
}

func (s *Server) persistProjectHookSelection(ctx context.Context, update projectHookSelectionUpdate) error {
	if err := s.writeProjectHookSelection(ctx, update.Workspace, update.Selected); err != nil {
		rollbackErr := s.cursors.ReplaceProjectHooks(update.Workspace.ID, update.Previous)
		if rollbackErr != nil {
			return errors.Join(err, fmt.Errorf("restore stored project hook selection: %w", rollbackErr))
		}
		return err
	}
	return nil
}

// importProjectHookSelection handles the Webchat-only ProjectCreated seam:
// projects can bring a versioned Webchat selection with them in .senpi/hooks.json.
func (s *Server) importProjectHookSelection(ws cursorstore.Workspace) error {
	s.projectHooksMu.Lock()
	defer s.projectHooksMu.Unlock()

	target, err := openScopedFS(ws.Path, projectHooksConfigPath)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("open project OmO hook config: %w", err)
	}
	defer target.root.Close()
	root, err := readProjectHooksConfig(target)
	if err != nil {
		return err
	}
	rawWebchat, ok := root["webchat"]
	if !ok {
		return nil
	}
	var webchat map[string]json.RawMessage
	if err := json.Unmarshal(rawWebchat, &webchat); err != nil || webchat == nil {
		return errInvalidProjectHooksConfig
	}
	rawSelection, ok := webchat["enabledHooks"]
	if !ok {
		return nil
	}
	var requested []string
	if err := json.Unmarshal(rawSelection, &requested); err != nil || requested == nil {
		return errInvalidProjectHooksConfig
	}
	selected := make(map[string]bool, len(requested))
	known := projecthooks.AllIDs()
	for _, id := range requested {
		if slices.Contains(known, id) {
			selected[id] = true
		}
	}
	normalized := make([]string, 0, len(selected))
	for _, id := range known {
		if selected[id] {
			normalized = append(normalized, id)
		}
	}
	if slices.Equal(s.cursors.ProjectHooks(ws.ID), normalized) {
		return nil
	}
	return s.cursors.ReplaceProjectHooks(ws.ID, normalized)
}

func (s *Server) writeProjectHookSelection(ctx context.Context, ws cursorstore.Workspace, ids []string) error {
	if ids == nil {
		ids = []string{}
	}
	target, err := openScopedFS(ws.Path, projectHooksConfigPath)
	if err != nil {
		return fmt.Errorf("open project OmO hook config: %w", err)
	}
	defer target.root.Close()

	root, err := readProjectHooksConfig(target)
	if err != nil {
		return err
	}
	hooks, ok := root["hooks"]
	if !ok {
		hooks = json.RawMessage(`{}`)
	} else {
		var groups map[string]json.RawMessage
		if err := json.Unmarshal(hooks, &groups); err != nil || groups == nil {
			return errInvalidProjectHooksConfig
		}
	}
	root["hooks"] = hooks

	webchat := make(map[string]json.RawMessage)
	if raw, ok := root["webchat"]; ok {
		if err := json.Unmarshal(raw, &webchat); err != nil || webchat == nil {
			return errInvalidProjectHooksConfig
		}
	}
	selection, err := json.Marshal(webchatHookSelection{Version: 1, EnabledHooks: ids})
	if err != nil {
		return fmt.Errorf("encode Webchat hook selection: %w", err)
	}
	var selectionFields map[string]json.RawMessage
	if err := json.Unmarshal(selection, &selectionFields); err != nil {
		return fmt.Errorf("decode Webchat hook selection: %w", err)
	}
	for key, value := range selectionFields {
		webchat[key] = value
	}
	root["webchat"], err = json.Marshal(webchat)
	if err != nil {
		return fmt.Errorf("encode Webchat hook config: %w", err)
	}
	content, err := json.MarshalIndent(root, "", "  ")
	if err != nil {
		return fmt.Errorf("encode native OmO hook config: %w", err)
	}
	content = append(content, '\n')

	if err := ctx.Err(); err != nil {
		return err
	}
	parentPath := filepath.Dir(target.relative)
	parent, err := target.root.OpenRoot(parentPath)
	if errors.Is(err, fs.ErrNotExist) {
		if mkdirErr := target.root.Mkdir(parentPath, s.newDirectoryMode()); mkdirErr != nil && !errors.Is(mkdirErr, fs.ErrExist) {
			return fmt.Errorf("create project OmO config directory: %w", mkdirErr)
		}
		parent, err = target.root.OpenRoot(parentPath)
	}
	if err != nil {
		return fmt.Errorf("open project OmO config directory: %w", err)
	}
	defer parent.Close()

	leaf := filepath.Base(target.relative)
	mode := s.newFileMode()
	if info, statErr := parent.Stat(leaf); statErr == nil {
		mode = info.Mode().Perm()
	} else if !errors.Is(statErr, os.ErrNotExist) {
		return fmt.Errorf("inspect project OmO hook config: %w", statErr)
	}
	if err := writeFileAtomicAt(atomicFileDestination{
		root:              parent,
		path:              leaf,
		mode:              mode,
		inheritDefaultACL: s.cfg != nil && s.cfg.MultiUser && s.pathUsesProjectACL(filepath.Join(target.base, target.relative)),
	}, content); err != nil {
		return fmt.Errorf("write project OmO hook config: %w", err)
	}
	return nil
}

func readProjectHooksConfig(target scopedFS) (map[string]json.RawMessage, error) {
	file, err := target.root.Open(target.relative)
	if errors.Is(err, fs.ErrNotExist) {
		return make(map[string]json.RawMessage), nil
	}
	if err != nil {
		return nil, fmt.Errorf("read project OmO hook config: %w", err)
	}
	defer file.Close()

	content, err := io.ReadAll(io.LimitReader(file, maxWriteBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read project OmO hook config: %w", err)
	}
	if len(content) > maxWriteBytes {
		return nil, errProjectHooksConfigTooLarge
	}
	var root map[string]json.RawMessage
	if err := json.Unmarshal(content, &root); err != nil || root == nil {
		return nil, errInvalidProjectHooksConfig
	}
	return root, nil
}

func (s *Server) writeProjectHookConfigError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, errInvalidProjectHooksConfig):
		writeError(w, http.StatusBadRequest, "native OmO hooks config is invalid")
	case errors.Is(err, errProjectHooksConfigTooLarge):
		writeError(w, http.StatusRequestEntityTooLarge, "native OmO hooks config is too large")
	default:
		s.logger.ErrorContext(r.Context(), "saving project OmO hooks config failed", "err", err)
		writeError(w, http.StatusInternalServerError, "failed to save project hooks")
	}
}
