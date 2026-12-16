package api

import (
	"fmt"
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

func (s *Server) sharedAdmissionError(userID, workspaceID string) *wsbridge.ChatAdmissionError {
	if !s.singleUser() && !s.cfg.MultiUser {
		if userID != "local" {
			return &wsbridge.ChatAdmissionError{Code: "requires_multi_user", Message: "Shared execution across identities requires --multi-user; sso-dev uses one local engine."}
		}
		for _, participant := range s.authorizer.ProjectParticipants(workspaceID) {
			if participant.ID != "local" {
				return &wsbridge.ChatAdmissionError{Code: "requires_multi_user", Message: "Shared execution across identities requires --multi-user; sso-dev uses one local engine."}
			}
		}
	}
	if _, err := s.sharedActor(userID); err != nil {
		return &wsbridge.ChatAdmissionError{Code: "requires_multi_user", Message: "Shared execution requires an active actor-owned engine; enable --multi-user and provision this user."}
	}
	if !s.sharedCheckpoint || s.sharedExecution == nil {
		return &wsbridge.ChatAdmissionError{Code: "shared_checkpoint_required", Message: "Shared execution requires the sealed actor-owned checkpoint engine capability."}
	}
	return nil
}

func (s *Server) sharedActor(userID string) (session.SharedActor, error) {
	if !s.cfg.MultiUser {
		if userID != "local" {
			return session.SharedActor{}, fmt.Errorf("shared execution in sso-dev only supports the local identity")
		}
		return session.SharedActor{ID: "local", Generation: "single-local"}, nil
	}
	if s.identities == nil {
		return session.SharedActor{}, fmt.Errorf("shared execution identity store is unavailable")
	}
	account, ok := s.identities.Account(userID)
	if !ok || !account.Provisioned || account.Locked || account.Deleted || account.UID <= 0 || account.GID <= 0 {
		return session.SharedActor{}, fmt.Errorf("shared execution account is not active")
	}
	// Account IDs are allocated monotonically and are never reused; the UID/GID
	// pair is therefore the stable account-incarnation key persisted with each
	// shared native binding.
	return session.SharedActor{ID: userID, Generation: fmt.Sprintf("uid-%d-gid-%d", account.UID, account.GID)}, nil
}

func (s *Server) admitChat(userID, chatID string) error {
	chat, err := s.cursors.GetChat(chatID)
	if err != nil || s.chatRole(userID, chat) == identity.RoleNone {
		return &wsbridge.ChatAdmissionError{Code: "no_chat", Message: "chat not found"}
	}
	switch chat.Mode {
	case cursorstore.ChatModeShared:
		if err := s.sharedAdmissionError(userID, chat.WorkspaceID); err != nil {
			return err
		}
		actor, err := s.sharedActor(userID)
		if err != nil {
			return &wsbridge.ChatAdmissionError{Code: "requires_multi_user", Message: "Shared execution requires an active actor-owned engine."}
		}
		if _, err := s.sharedExecution.Admit(chatID, actor, true); err != nil {
			return &wsbridge.ChatAdmissionError{Code: "shared_state_unavailable", Message: err.Error()}
		}
		return nil
	case cursorstore.ChatModeUnclassified:
		return &wsbridge.ChatAdmissionError{Code: "runtime_mode_required", Message: "Choose an explicit continuation mode; private continuation must fork legacy history."}
	case cursorstore.ChatModeIsolated:
		if !s.singleUser() && !s.cfg.MultiUser {
			return &wsbridge.ChatAdmissionError{Code: "requires_multi_user", Message: "Private execution requires --multi-user; sso-dev cannot isolate users."}
		}
		if s.cfg.MultiUser && chat.EngineOwner != "" && chat.EngineOwner != chat.AccessOwner(false) {
			return &wsbridge.ChatAdmissionError{Code: "engine_owner_mismatch", Message: "The private chat must use its creator's engine; explicit adoption is required."}
		}
		if cursorstore.IsInPlaceSession(chat) {
			return &wsbridge.ChatAdmissionError{Code: "private_continuation_required", Message: "Fork legacy shared history into a private session before executing."}
		}
		return nil
	default:
		return &wsbridge.ChatAdmissionError{Code: "runtime_mode_required", Message: "Select a supported chat mode."}
	}
}

func writeChatAdmissionError(w http.ResponseWriter, err *wsbridge.ChatAdmissionError) {
	writeJSON(w, http.StatusConflict, map[string]string{"code": err.Code, "error": err.Message})
}
