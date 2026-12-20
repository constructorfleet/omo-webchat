package cursorstore

import (
	"encoding/json"
	"slices"
)

func cloneHookOptions(options map[string]json.RawMessage) map[string]json.RawMessage {
	if options == nil {
		return nil
	}
	cloned := make(map[string]json.RawMessage, len(options))
	for id, raw := range options {
		cloned[id] = append(json.RawMessage(nil), raw...)
	}
	return cloned
}

func (s *Store) ProjectHooks(projectID string) []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return slices.Clone(s.data.ProjectHooks[projectID])
}

// SetProjectHook changes a single registry entry without losing concurrent toggles.
func (s *Store) SetProjectHook(projectID, id string, enabled bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.hasWorkspaceLocked(projectID) {
		return ErrNotFound
	}
	candidate := cloneState(s.data)
	hooks := candidate.ProjectHooks[projectID]
	i := slices.Index(hooks, id)
	if enabled == (i >= 0) {
		return nil
	}
	if enabled {
		if candidate.ProjectHooks == nil {
			candidate.ProjectHooks = make(map[string][]string)
		}
		candidate.ProjectHooks[projectID] = append(hooks, id)
	} else if len(hooks) == 1 {
		delete(candidate.ProjectHooks, projectID)
	} else {
		candidate.ProjectHooks[projectID] = slices.Delete(hooks, i, i+1)
	}
	return s.flushLocked(candidate)
}

// ReplaceProjectHooks atomically installs an enabled registry selection.
func (s *Store) ReplaceProjectHooks(projectID string, hooks []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.hasWorkspaceLocked(projectID) {
		return ErrNotFound
	}
	candidate := cloneState(s.data)
	if len(hooks) == 0 {
		delete(candidate.ProjectHooks, projectID)
	} else {
		if candidate.ProjectHooks == nil {
			candidate.ProjectHooks = make(map[string][]string)
		}
		candidate.ProjectHooks[projectID] = slices.Clone(hooks)
	}
	return s.flushLocked(candidate)
}

func (s *Store) ProjectHookOptions(projectID string) map[string]json.RawMessage {
	s.mu.Lock()
	defer s.mu.Unlock()
	return cloneHookOptions(s.data.ProjectHookOptions[projectID])
}

func (s *Store) ReplaceProjectHookConfig(projectID string, hooks []string, options map[string]json.RawMessage) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.hasWorkspaceLocked(projectID) {
		return ErrNotFound
	}
	candidate := cloneState(s.data)
	if len(hooks) == 0 {
		delete(candidate.ProjectHooks, projectID)
	} else {
		if candidate.ProjectHooks == nil {
			candidate.ProjectHooks = make(map[string][]string)
		}
		candidate.ProjectHooks[projectID] = slices.Clone(hooks)
	}
	if len(options) == 0 {
		delete(candidate.ProjectHookOptions, projectID)
	} else {
		if candidate.ProjectHookOptions == nil {
			candidate.ProjectHookOptions = make(map[string]map[string]json.RawMessage)
		}
		candidate.ProjectHookOptions[projectID] = cloneHookOptions(options)
	}
	return s.flushLocked(candidate)
}
