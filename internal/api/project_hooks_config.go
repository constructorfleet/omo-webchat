package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

const projectHooksConfigPath = ".senpi/hooks.json"

var (
	errInvalidProjectHooksConfig  = errors.New("invalid native OmO hooks config")
	errProjectHooksConfigTooLarge = errors.New("native OmO hooks config is too large")
)

type projectHookSelectionUpdate struct {
	Workspace cursorstore.Workspace
	Previous  []string
}

func (s *Server) persistProjectHookSelection(ctx context.Context, update projectHookSelectionUpdate) error {
	if err := s.writeProjectHookRuntimeConfig(ctx, update.Workspace); err != nil {
		rollbackErr := s.cursors.ReplaceProjectHooks(update.Workspace.ID, update.Previous)
		if rollbackErr != nil {
			return errors.Join(err, fmt.Errorf("restore stored project hook selection: %w", rollbackErr))
		}
		return err
	}
	return nil
}

// importProjectHookSelection seeds server-owned Webchat settings at workspace
// creation. Ordinary project-file edits do not change the private runtime state.
func (s *Server) importProjectHookSelection(ws cursorstore.Workspace) error {
	s.projectHooksMu.Lock()
	defer s.projectHooksMu.Unlock()
	return s.importProjectHookSelectionLocked(ws)
}

func (s *Server) importProjectHookRuntimeConfig(ctx context.Context, ws cursorstore.Workspace) error {
	s.projectHooksMu.Lock()
	defer s.projectHooksMu.Unlock()
	previous := s.cursors.ProjectHooks(ws.ID)
	previousOptions := s.cursors.ProjectHookOptions(ws.ID)
	if err := s.importProjectHookSelectionLocked(ws); err != nil {
		return err
	}
	if err := s.writeProjectHookRuntimeConfig(ctx, ws); err != nil {
		rollbackErr := s.cursors.ReplaceProjectHookConfig(ws.ID, previous, previousOptions)
		if rollbackErr != nil {
			return errors.Join(err, fmt.Errorf("restore stored project hook config: %w", rollbackErr))
		}
		return err
	}
	return nil
}

func (s *Server) importProjectHookSelectionLocked(ws cursorstore.Workspace) error {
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
	selected := s.cursors.ProjectHooks(ws.ID)
	if rawSelection, ok := webchat["enabledHooks"]; ok {
		var requested []string
		if err := json.Unmarshal(rawSelection, &requested); err != nil || requested == nil {
			return errInvalidProjectHooksConfig
		}
		selectedSet := make(map[string]bool, len(requested))
		known := projecthooks.AllIDs()
		for _, id := range requested {
			if slices.Contains(known, id) {
				selectedSet[id] = true
			}
		}
		selected = make([]string, 0, len(selectedSet))
		for _, id := range known {
			if selectedSet[id] {
				selected = append(selected, id)
			}
		}
	}
	options := s.cursors.ProjectHookOptions(ws.ID)
	if rawOptions, ok := webchat["options"]; ok {
		if err := json.Unmarshal(rawOptions, &options); err != nil || options == nil {
			return errInvalidProjectHooksConfig
		}
	}
	if err := s.cursors.ReplaceProjectHookConfig(ws.ID, selected, options); err != nil {
		return err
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
		s.logger.ErrorContext(r.Context(), "saving project hook config failed", "err", err)
		writeError(w, http.StatusInternalServerError, "failed to save project hooks")
	}
}
