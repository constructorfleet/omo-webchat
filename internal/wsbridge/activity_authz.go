package wsbridge

import (
	"errors"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
)

func (c *connection) activityVisible(summary session.Summary) bool {
	if c.bridge.cfg.Store == nil {
		return false
	}
	chat, err := c.bridge.cfg.Store.GetChat(summary.ChatID)
	if errors.Is(err, cursorstore.ErrNotFound) {
		return !c.bridge.cfg.MultiUser && c.principal.Admin
	}
	if err != nil || c.chatRole(summary.ChatID) < identity.RoleFollower {
		return false
	}
	if chat.Mode != cursorstore.ChatModeShared {
		return true
	}
	if c.bridge.cfg.SharedExecution == nil || c.bridge.cfg.SharedActor == nil {
		return false
	}
	actor, err := c.bridge.cfg.SharedActor(c.ctx, c.principal.UserID)
	if err != nil {
		return false
	}
	controller, ok := c.bridge.cfg.SharedExecution.Controller(summary.ChatID)
	if !ok || actor != controller.Actor {
		return false
	}
	c.stateMu.Lock()
	matchesEpoch := !c.sharedObserver && c.sharedActor == controller.Actor && c.sharedEpoch == controller.Epoch
	c.stateMu.Unlock()
	return matchesEpoch
}
