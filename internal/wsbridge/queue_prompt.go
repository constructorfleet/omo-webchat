package wsbridge

import (
	"errors"

	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/sendqueue"
)

func (h *Handler) beginPromptDispatch(chatID string) (sendqueue.Item, bool, error) {
	chat, err := h.cfg.Store.GetChat(chatID)
	if err != nil {
		return sendqueue.Item{}, false, err
	}
	item, ok, err := h.cfg.SendQueue.BeginDispatch(chatID)
	if err != nil || !ok {
		return item, ok, err
	}
	if item.DispatchState == sendqueue.DispatchAttempted {
		if item.DispatchText != "" {
			item.Text = item.DispatchText
		}
		return item, true, nil
	}
	if admit := h.cfg.AdmitChat; admit != nil {
		admissionErr := admit(item.AuthorID, chatID)
		if admissionErr == nil && (h.cfg.AuthorizeChat == nil || h.cfg.AuthorizeChat(item.AuthorID, chatID) < identity.RoleEditor) {
			admissionErr = &ChatAdmissionError{Code: "forbidden", Message: "Queued sender no longer has execution access."}
		}
		if admissionErr != nil {
			_, restoreErr := h.cfg.SendQueue.RestoreDispatch(chatID, item.DeliveryID)
			return sendqueue.Item{}, false, errors.Join(admissionErr, restoreErr)
		}
	}
	user := identity.User{}
	memberCount := 0
	if promptAuthor := h.cfg.PromptAuthor; promptAuthor != nil {
		if currentUser, currentMemberCount, found := promptAuthor(item.AuthorID, chat.WorkspaceID); found {
			user = currentUser
			memberCount = currentMemberCount
		}
	}
	item.Text = promptEnvelope(item.Text, user, memberCount)
	return item, true, nil
}
