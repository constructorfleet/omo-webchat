package cursorstore

import "slices"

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
