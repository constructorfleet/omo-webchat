package wsbridge

import (
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

// ChatAdmissionError is a machine-readable refusal shared by HTTP and WS.
type ChatAdmissionError struct {
	Code    string
	Message string
}

func (e *ChatAdmissionError) Error() string { return e.Message }

func (c *connection) chatRole(chatID string) identity.Role {
	if authorize := c.bridge.cfg.AuthorizeChat; authorize != nil {
		return authorize(c.principal.UserID, chatID)
	}
	// Standalone bridge consumers supply project authorization only. The API
	// always installs both chat policy callbacks in newRunWebSocketBridge.
	if c.bridge.cfg.Store == nil {
		return identity.RoleNone
	}
	chat, err := c.bridge.cfg.Store.GetChat(chatID)
	if err != nil {
		if c.principal.Admin {
			return c.role("")
		}
		return identity.RoleNone
	}
	return c.role(chat.WorkspaceID)
}

func (c *connection) admitChat(chatID string) error {
	if admit := c.bridge.cfg.AdmitChat; admit != nil {
		return admit(c.principal.UserID, chatID)
	}
	return nil
}
