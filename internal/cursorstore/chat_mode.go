package cursorstore

// ChatMode is persisted independently of engine routing. Empty is a legacy,
// unclassified record, never an implicit shared choice.
type ChatMode string

const (
	ChatModeUnclassified ChatMode = ""
	ChatModeIsolated     ChatMode = "isolated"
	ChatModeShared       ChatMode = "shared"
)

// AccessOwner resolves attribution, not engine routing. An explicit creator
// wins over takeover metadata. A shared local engine identifies nobody in a
// multi-identity deployment; unattributed rows require explicit adoption.
func (c Chat) AccessOwner(singleUser bool) string {
	if c.CreatedBy != "" {
		return c.CreatedBy
	}
	if singleUser {
		return "local"
	}
	if c.EngineOwner != "local" {
		return c.EngineOwner
	}
	return ""
}

// VisibleTo applies chat privacy after the caller has checked project access.
func (c Chat) VisibleTo(userID string, singleUser bool) bool {
	switch c.Mode {
	case ChatModeShared:
		return true
	case ChatModeUnclassified, ChatModeIsolated:
		owner := c.AccessOwner(singleUser)
		return owner != "" && owner == userID
	default:
		return false
	}
}
