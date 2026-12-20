package cursorstore

import (
	"encoding/json"
	"slices"
)

// cloneState deep-copies the state so a failed flush can be discarded
// without corrupting live data through shared slices or maps.
func cloneState(src State) State {
	out := State{
		Workspaces: make([]Workspace, len(src.Workspaces)),
	}
	copy(out.Workspaces, src.Workspaces)
	if src.EnrollmentTombstones != nil {
		out.EnrollmentTombstones = make(map[string]bool, len(src.EnrollmentTombstones))
		for id, deleted := range src.EnrollmentTombstones {
			out.EnrollmentTombstones[id] = deleted
		}
	}
	if src.Chats != nil {
		out.Chats = make(map[string]Chat, len(src.Chats))
		for id, chat := range src.Chats {
			out.Chats[id] = chat
		}
	}
	if src.UserTurnDisplay != nil {
		out.UserTurnDisplay = make(map[string]TurnDisplaySettings, len(src.UserTurnDisplay))
		for id, settings := range src.UserTurnDisplay {
			out.UserTurnDisplay[id] = settings
		}
	}
	if src.ProjectTurnDisplay != nil {
		out.ProjectTurnDisplay = make(map[string]TurnDisplaySettings, len(src.ProjectTurnDisplay))
		for id, settings := range src.ProjectTurnDisplay {
			out.ProjectTurnDisplay[id] = settings
		}
	}
	if src.ProjectHooks != nil {
		out.ProjectHooks = make(map[string][]string, len(src.ProjectHooks))
		for id, hooks := range src.ProjectHooks {
			out.ProjectHooks[id] = slices.Clone(hooks)
		}
	}
	if src.ProjectHookOptions != nil {
		out.ProjectHookOptions = make(map[string]map[string]json.RawMessage, len(src.ProjectHookOptions))
		for id, options := range src.ProjectHookOptions {
			out.ProjectHookOptions[id] = cloneHookOptions(options)
		}
	}
	if len(src.Layout) > 0 {
		out.Layout = make(json.RawMessage, len(src.Layout))
		copy(out.Layout, src.Layout)
	}
	return out
}
