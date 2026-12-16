package api

import (
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
)

func (s *Server) singleUser() bool {
	return s.cfg.OIDCIssuer == "" && !s.cfg.MultiUser
}

// chatRole is the common visibility boundary for HTTP, WebSocket frames,
// catalogs and subscriptions. Project ownership never overrides chat privacy.
func (s *Server) chatRole(userID string, chat cursorstore.Chat) identity.Role {
	role := s.wsRole(userID, chat.WorkspaceID)
	if role == identity.RoleNone || !chat.VisibleTo(userID, s.singleUser()) {
		return identity.RoleNone
	}
	return role
}

func (s *Server) visibleChats(userID, workspaceID string) []cursorstore.Chat {
	out := make([]cursorstore.Chat, 0)
	for _, chat := range s.cursors.ListChats(workspaceID) {
		if s.chatRole(userID, chat) != identity.RoleNone {
			out = append(out, chat)
		}
	}
	return out
}
