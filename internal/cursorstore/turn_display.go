package cursorstore

import (
	"fmt"
)

type TurnBlockType string

const (
	TurnBlockThinking  TurnBlockType = "thinking"
	TurnBlockTools     TurnBlockType = "tools"
	TurnBlockSubagents TurnBlockType = "subagents"
	TurnBlockSummaries TurnBlockType = "summaries"
	TurnBlockHooks     TurnBlockType = "hooks"
	TurnBlockAnswers   TurnBlockType = "answers"
)

type TurnDisplayMode string

const (
	TurnDisplayHide      TurnDisplayMode = "hide"
	TurnDisplayMinimal   TurnDisplayMode = "minimal"
	TurnDisplayCollapsed TurnDisplayMode = "collapsed"
	TurnDisplayExpanded  TurnDisplayMode = "expanded"
)

// TurnDisplaySettings stores only explicit modes; empty fields inherit.
type TurnDisplaySettings struct {
	Thinking  TurnDisplayMode `json:"thinking,omitempty"`
	Tools     TurnDisplayMode `json:"tools,omitempty"`
	Subagents TurnDisplayMode `json:"subagents,omitempty"`
	Summaries TurnDisplayMode `json:"summaries,omitempty"`
	Hooks     TurnDisplayMode `json:"hooks,omitempty"`
	Answers   TurnDisplayMode `json:"answers,omitempty"`
}

// TurnDisplayPatch uses a nil mode to remove a setting and inherit.
type TurnDisplayPatch map[TurnBlockType]*TurnDisplayMode

func (settings TurnDisplaySettings) Mode(block TurnBlockType) (TurnDisplayMode, bool) {
	switch block {
	case TurnBlockThinking:
		return settings.Thinking, settings.Thinking != ""
	case TurnBlockTools:
		return settings.Tools, settings.Tools != ""
	case TurnBlockSubagents:
		return settings.Subagents, settings.Subagents != ""
	case TurnBlockSummaries:
		return settings.Summaries, settings.Summaries != ""
	case TurnBlockHooks:
		return settings.Hooks, settings.Hooks != ""
	case TurnBlockAnswers:
		return settings.Answers, settings.Answers != ""
	default:
		return "", false
	}
}

func (settings TurnDisplaySettings) patch(patch TurnDisplayPatch) (TurnDisplaySettings, error) {
	for block, mode := range patch {
		if mode != nil && !validTurnDisplayMode(*mode) {
			return TurnDisplaySettings{}, fmt.Errorf("%w: mode %q", ErrInvalidTurnDisplay, *mode)
		}
		switch block {
		case TurnBlockThinking:
			settings.Thinking = patchValue(mode)
		case TurnBlockTools:
			settings.Tools = patchValue(mode)
		case TurnBlockSubagents:
			settings.Subagents = patchValue(mode)
		case TurnBlockSummaries:
			settings.Summaries = patchValue(mode)
		case TurnBlockHooks:
			settings.Hooks = patchValue(mode)
		case TurnBlockAnswers:
			settings.Answers = patchValue(mode)
		default:
			return TurnDisplaySettings{}, fmt.Errorf("%w: block %q", ErrInvalidTurnDisplay, block)
		}
	}
	return settings, nil
}

func patchValue(mode *TurnDisplayMode) TurnDisplayMode {
	if mode == nil {
		return ""
	}
	return *mode
}

func validTurnDisplayMode(mode TurnDisplayMode) bool {
	switch mode {
	case TurnDisplayHide, TurnDisplayMinimal, TurnDisplayCollapsed, TurnDisplayExpanded:
		return true
	default:
		return false
	}
}

func (s *Store) UserTurnDisplay(userID string) TurnDisplaySettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.data.UserTurnDisplay[userID]
}

func (s *Store) PatchUserTurnDisplay(userID string, patch TurnDisplayPatch) error {
	if userID == "" {
		return fmt.Errorf("%w: empty user ID", ErrInvalidTurnDisplay)
	}
	current := TurnDisplaySettings{}
	s.mu.Lock()
	defer s.mu.Unlock()
	candidate := cloneState(s.data)
	current = candidate.UserTurnDisplay[userID]
	updated, err := current.patch(patch)
	if err != nil {
		return err
	}
	if updated == (TurnDisplaySettings{}) {
		delete(candidate.UserTurnDisplay, userID)
	} else {
		if candidate.UserTurnDisplay == nil {
			candidate.UserTurnDisplay = make(map[string]TurnDisplaySettings)
		}
		candidate.UserTurnDisplay[userID] = updated
	}
	return s.flushLocked(candidate)
}

func (s *Store) ProjectTurnDisplay(projectID string) TurnDisplaySettings {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.data.ProjectTurnDisplay[projectID]
}

func (s *Store) PatchProjectTurnDisplay(projectID string, patch TurnDisplayPatch) error {
	if projectID == "" {
		return fmt.Errorf("%w: empty project ID", ErrInvalidTurnDisplay)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if !s.hasWorkspaceLocked(projectID) {
		return ErrNotFound
	}
	candidate := cloneState(s.data)
	updated, err := candidate.ProjectTurnDisplay[projectID].patch(patch)
	if err != nil {
		return err
	}
	if updated == (TurnDisplaySettings{}) {
		delete(candidate.ProjectTurnDisplay, projectID)
	} else {
		if candidate.ProjectTurnDisplay == nil {
			candidate.ProjectTurnDisplay = make(map[string]TurnDisplaySettings)
		}
		candidate.ProjectTurnDisplay[projectID] = updated
	}
	return s.flushLocked(candidate)
}

func (s *Store) PatchChatTurnDisplay(chatID string, patch TurnDisplayPatch) error {
	return s.updateChatFields(chatID, func(chat *Chat) error {
		updated, err := chat.TurnDisplay.patch(patch)
		if err != nil {
			return err
		}
		chat.TurnDisplay = updated
		return nil
	})
}
