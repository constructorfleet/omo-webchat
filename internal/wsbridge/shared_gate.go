package wsbridge

import (
	"context"
	"errors"
	"strconv"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/wscontract"
)

func (c *connection) handleSharedObserverFrame(ctx context.Context, chatID string, frame wscontract.ClientFrame) {
	switch typed := frame.(type) {
	case *wscontract.ChatSendFrame:
		if typed.Run.Kind != "prompt" && typed.Run.Kind != "follow_up" && typed.Run.Kind != "followUp" {
			c.sendError("shared_controller_required", "only the current shared controller may steer or control a native run", typed.Type, requestID(frame))
			return
		}
		requestID := requestID(frame)
		if requestID == "" {
			c.sendError("bad_frame", "shared actions require a requestId for actor-scoped deduplication", typed.Type, "")
			return
		}
		actor, err := c.bridge.cfg.SharedActor(ctx, c.principal.UserID)
		if err != nil {
			c.sendSessionError(err, typed.Type, requestID)
			return
		}
		if !c.sharedActorMatches(actor) {
			c.sendError("shared_actor_changed", "reconnect after the shared account generation changes", typed.Type, requestID)
			return
		}
		media := make([]session.SharedMedia, len(typed.Run.Images))
		for i, image := range typed.Run.Images {
			media[i] = session.SharedMedia{Data: image.Data, MimeType: image.MimeType}
		}
		action, err := c.bridge.cfg.SharedExecution.EnqueueActionWithMedia(chatID, actor, requestID, string(typed.Run.Kind), typed.Run.Message, media)
		if err != nil {
			if errors.Is(err, session.ErrSharedRequestConflict) {
				c.sendError("request_id_conflict", err.Error(), typed.Type, requestID)
				return
			}
			c.sendSessionError(err, typed.Type, requestID)
			return
		}
		if action.State == session.SharedActionCancelled {
			c.sendError("shared_action_revoked", "queued shared action was revoked before dispatch", typed.Type, requestID)
			return
		}
		c.sendAck(typed.Type, requestID)
		c.bridge.broadcastSharedQueue(chatID)
		c.bridge.scheduleSharedActionDispatch(chatID)
	case *wscontract.ChatAbortFrame, *wscontract.ChatSetFrame, *wscontract.ChatCompactFrame,
		*wscontract.ApprovalRespondFrame, *wscontract.ApprovalProgressFrame:
		actor, err := c.bridge.cfg.SharedActor(ctx, c.principal.UserID)
		if err != nil || !c.sharedActorMatches(actor) {
			c.sendError("shared_controller_required", "only the active shared actor may control this native route", frameType(frame), requestID(frame))
			return
		}
		controller, ok := c.bridge.cfg.SharedExecution.Controller(chatID)
		if !ok || actor != controller.Actor {
			c.sendError("shared_controller_required", "only the current shared controller may control this native route", frameType(frame), requestID(frame))
			return
		}
		c.runSharedControllerControl(ctx, chatID, actor, controller, frame)
	case *wscontract.ActivityRefreshFrame:
		c.writeSharedProjection(chatID, c.bindingGeneration)
	case *wscontract.ChatCommandsFrame, *wscontract.ChatModelsFrame, *wscontract.ChatStatsFrame, *wscontract.ChatResumeFrame:
		c.writeSharedProjection(chatID, c.bindingGeneration)
	case *wscontract.ChatCloseFrame, *wscontract.ChatDisconnectFrame:
		c.unbind()
	default:
		c.sendError("shared_controller_required", "shared native controls require the current controller and epoch", frameType(frame), requestID(frame))
	}
}

func (c *connection) sharedActorMatches(actor session.SharedActor) bool {
	c.stateMu.Lock()
	defer c.stateMu.Unlock()
	return c.sharedObserver && c.sharedActor == actor
}

func (c *connection) runSharedControllerControl(ctx context.Context, chatID string, actor session.SharedActor, controller session.SharedController, frame wscontract.ClientFrame) {
	if c.bridge.cfg.Manager == nil || c.bridge.cfg.Store == nil {
		c.sendError("shared_action_unavailable", "shared session manager is unavailable", frameType(frame), requestID(frame))
		return
	}
	chat, err := c.bridge.cfg.Store.GetChat(chatID)
	if err != nil {
		c.sendSessionError(err, frameType(frame), requestID(frame))
		return
	}
	ref := sharedChatRef{chatRef: chatRef{id: chat.ID, cwd: chat.CWD}, actor: actor, epoch: controller.Epoch}
	validate := func() error {
		if c.bridge.cfg.AuthorizeChat == nil || c.bridge.cfg.AuthorizeChat(actor.ID, chatID) < identity.RoleEditor {
			return session.ErrSharedRevoked
		}
		currentActor, err := c.bridge.cfg.SharedActor(ctx, actor.ID)
		if err != nil || currentActor != actor {
			return session.ErrSharedRevoked
		}
		if c.bridge.cfg.AdmitChat != nil {
			if err := c.bridge.cfg.AdmitChat(actor.ID, chatID); err != nil {
				return err
			}
		}
		current, ok := c.bridge.cfg.SharedExecution.Controller(chatID)
		if !ok || current != controller {
			return session.ErrSharedStaleEpoch
		}
		return nil
	}
	sub := sharedSessionSubscriber{}
	_, _, detach, err := c.bridge.cfg.Manager.AcquireInitializedCheckedAndRun(ctx, ref, sub, nil, validate, func(sess *session.Session) error {
		switch typed := frame.(type) {
		case *wscontract.ChatAbortFrame:
			return sess.Abort(ctx)
		case *wscontract.ChatSetFrame:
			requestID := deref(typed.RequestID)
			if typed.Model != nil {
				if err := sess.SetModel(ctx, typed.Model.Provider, typed.Model.ModelID, requestID); err != nil {
					return err
				}
			}
			if typed.ThinkingLevel != nil {
				if err := sess.SetThinking(ctx, *typed.ThinkingLevel, requestID); err != nil {
					return err
				}
			}
			return nil
		case *wscontract.ChatCompactFrame:
			return sess.CompactDetached(ctx)
		case *wscontract.ApprovalRespondFrame:
			return sess.RespondApprovalFrame(ctx, *typed)
		case *wscontract.ApprovalProgressFrame:
			sess.ProgressApproval(ctx, *typed)
			return nil
		default:
			return errors.New("unsupported shared controller action")
		}
	})
	if detach != nil {
		defer detach()
	}
	if err != nil {
		c.sendSessionError(err, frameType(frame), requestID(frame))
		return
	}
	c.sendAck(frameType(frame), requestID(frame))
}

type sharedSessionSubscriber struct{}

func (sharedSessionSubscriber) Deliver(session.Frame) {}
func (sharedSessionSubscriber) Cancel() error         { return nil }

func (h *Handler) scheduleSharedActionDispatch(chatID string) {
	if h.cfg.Manager == nil || h.shuttingDown.Load() {
		return
	}
	h.cfg.Manager.EnqueueChat(chatID, func() {
		ctx, cancel := context.WithTimeout(h.cfg.Context, h.cfg.HistoryTimeout)
		defer cancel()
		h.flushSharedActions(ctx, chatID)
	})
}

func (h *Handler) flushSharedActions(ctx context.Context, chatID string) {
	if h.cfg.SharedExecution == nil || h.cfg.SharedActor == nil || h.cfg.Store == nil || h.cfg.Manager == nil {
		return
	}
	controller, ok := h.cfg.SharedExecution.Controller(chatID)
	if !ok {
		return
	}
	var next *session.SharedAction
	for _, action := range h.cfg.SharedExecution.Actions(chatID) {
		if action.State == session.SharedActionDispatched || action.State == session.SharedActionUncertain {
			return
		}
		if action.State != session.SharedActionQueued {
			continue
		}
		actor, actorErr := h.cfg.SharedActor(ctx, action.Actor.ID)
		authorized := h.cfg.AuthorizeChat != nil && h.cfg.AuthorizeChat(action.Actor.ID, chatID) >= identity.RoleEditor
		admitted := h.cfg.AdmitChat != nil && h.cfg.AdmitChat(action.Actor.ID, chatID) == nil
		if actorErr == nil && actor == action.Actor && authorized && admitted {
			next = &action
			break
		}
		if _, err := h.cfg.SharedExecution.RevokeActor(chatID, action.Actor); err != nil {
			h.cfg.Logger.Error("revoking unauthorized shared action", "chat_id", chatID, "actor_id", action.Actor.ID, "error", err)
			return
		}
		h.broadcastSharedQueue(chatID)
	}
	if next == nil {
		return
	}
	if current, ok := h.cfg.Manager.Get(chatID); ok && current.SharedQuiescence() != nil {
		return
	}
	if current, ok := h.cfg.Manager.Get(chatID); ok && !h.publishSharedDraft(chatID, current) {
		return
	}

	if next.Actor != controller.Actor {
		var transferred session.SharedController
		err := h.cfg.Manager.StopAndMutateSharedControllerInFlight(ctx, chatID, func() error {
			var transferErr error
			transferred, transferErr = h.cfg.SharedExecution.Transfer(chatID, next.Actor, func() error { return nil })
			return transferErr
		})
		if err != nil {
			if !errors.Is(err, session.ErrSharedNotQuiescent) {
				h.cfg.Logger.Error("transferring shared controller", "chat_id", chatID, "actor_id", next.Actor.ID, "error", err)
			}
			return
		}
		controller = transferred
		h.broadcastSharedController(chatID, controller)
	}

	record, err := h.cfg.Store.GetChat(chatID)
	if err != nil {
		h.cfg.Logger.Error("loading shared chat for dispatch", "chat_id", chatID, "error", err)
		return
	}
	ref := sharedChatRef{
		chatRef: chatRef{id: chatID, cwd: record.CWD},
		actor:   next.Actor,
		epoch:   controller.Epoch,
	}
	validate := func() error {
		actor, err := h.cfg.SharedActor(ctx, next.Actor.ID)
		if err != nil || actor != next.Actor {
			return session.ErrSharedRevoked
		}
		if h.cfg.AuthorizeChat == nil || h.cfg.AuthorizeChat(next.Actor.ID, chatID) < identity.RoleEditor {
			return session.ErrSharedRevoked
		}
		if h.cfg.AdmitChat != nil {
			if err := h.cfg.AdmitChat(next.Actor.ID, chatID); err != nil {
				return err
			}
		}
		current, ok := h.cfg.SharedExecution.Controller(chatID)
		if !ok || current != controller {
			return session.ErrSharedStaleEpoch
		}
		return nil
	}
	_, _, detach, err := h.cfg.Manager.AcquireSharedActionInFlight(ctx, ref, sharedSessionSubscriber{}, validate, func(sess *session.Session) error {
		action, err := h.cfg.SharedExecution.DispatchAction(chatID, controller, next.Actor, next.RequestID)
		if err != nil {
			return err
		}
		return h.sendSharedAction(ctx, chatID, controller, action, sess)
	})
	if detach != nil {
		detach()
	}
	if errors.Is(err, session.ErrSharedRevoked) {
		_, _ = h.cfg.SharedExecution.RevokeActor(chatID, next.Actor)
	} else if err != nil {
		h.cfg.Logger.Error("dispatching shared action", "chat_id", chatID, "request_id", next.RequestID, "error", err)
	}
	h.broadcastSharedQueue(chatID)
}

func (h *Handler) sendSharedAction(ctx context.Context, chatID string, controller session.SharedController, action session.SharedAction, sess *session.Session) error {
	if sess.SharedActor() != action.Actor || sess.SharedControllerEpoch() != controller.Epoch {
		_ = h.cfg.SharedExecution.MarkActionUncertain(chatID, action.Actor, action.RequestID)
		return session.ErrSharedStaleEpoch
	}
	prompt := sess.SanitizeSharedText(action.Prompt)
	op := &chatSendOperation{
		kind: action.Kind, message: prompt, requestID: action.RequestID,
		images: make([]map[string]string, len(action.Media)),
	}
	for i, image := range action.Media {
		op.images[i] = map[string]string{"type": "image", "data": image.Data, "mimeType": image.MimeType}
	}
	err := op.send(ctx, sess, func(completionErr error) {
		if completionErr == nil {
			if err := h.cfg.SharedExecution.SettleAction(chatID, action.Actor, action.RequestID); err != nil {
				h.cfg.Logger.Error("settling shared action", "chat_id", chatID, "request_id", action.RequestID, "error", err)
				return
			}
			h.scheduleSharedActionDispatch(chatID)
		} else if err := h.cfg.SharedExecution.MarkActionUncertain(chatID, action.Actor, action.RequestID); err != nil {
			h.cfg.Logger.Error("recording uncertain shared action", "chat_id", chatID, "request_id", action.RequestID, "error", err)
		}
		h.broadcastSharedQueue(chatID)
	})
	if err != nil {
		if markErr := h.cfg.SharedExecution.MarkActionUncertain(chatID, action.Actor, action.RequestID); markErr != nil {
			h.cfg.Logger.Error("recording failed shared action", "chat_id", chatID, "request_id", action.RequestID, "error", markErr)
		}
		return err
	}
	media := make([]session.SharedMedia, len(action.Media))
	for i, image := range action.Media {
		media[i] = session.SharedMedia{Data: image.Data, MimeType: image.MimeType}
	}
	if err := sess.QueueSharedMessage(session.SharedMessage{Actor: action.Actor.ID, Role: "user", Text: prompt, Media: media}); err != nil {
		_ = h.cfg.SharedExecution.MarkActionUncertain(chatID, action.Actor, action.RequestID)
		return err
	}
	return nil
}

func (h *Handler) publishSharedDraft(chatID string, sess *session.Session) bool {
	if sess == nil || h.cfg.SharedExecution == nil {
		return true
	}
	actor, epoch := sess.SharedActor(), sess.SharedControllerEpoch()
	controller, ok := h.cfg.SharedExecution.Controller(chatID)
	if !ok || controller.Actor != actor || controller.Epoch != epoch {
		return true
	}
	if h.cfg.SharedActor == nil || h.cfg.AuthorizeChat == nil || h.cfg.AdmitChat == nil {
		return false
	}
	currentActor, actorErr := h.cfg.SharedActor(h.cfg.Context, actor.ID)
	authorized := h.cfg.AuthorizeChat != nil && h.cfg.AuthorizeChat(actor.ID, chatID) >= identity.RoleEditor
	admitted := h.cfg.AdmitChat != nil && h.cfg.AdmitChat(actor.ID, chatID) == nil
	if actorErr != nil || currentActor != actor || !authorized || !admitted {
		if _, err := h.cfg.SharedExecution.RevokeActor(chatID, actor); err != nil {
			h.cfg.Logger.Error("revoking shared publisher", "chat_id", chatID, "actor_id", actor.ID, "error", err)
			return false
		}
		sess.TakeSharedMessages()
		h.broadcastSharedQueue(chatID)
		return true
	}
	messages := sess.TakeSharedMessages()
	if len(messages) == 0 {
		return true
	}
	if _, err := h.cfg.SharedExecution.Publish(chatID, actor, epoch, messages); err != nil {
		sess.RestoreSharedMessages(messages)
		h.cfg.Logger.Error("publishing shared turn", "chat_id", chatID, "actor_id", actor.ID, "error", err)
		return false
	}
	h.broadcastSharedProjection(chatID)
	return true
}

func (h *Handler) broadcastSharedProjection(chatID string) {
	if h.cfg.SharedExecution == nil {
		return
	}
	controller, _, _, ok := h.cfg.SharedExecution.Projection(chatID)
	if !ok {
		return
	}
	h.conns.Range(func(_, value any) bool {
		conn := value.(*connection)
		conn.stateMu.Lock()
		bound := !conn.closed.Load() && conn.chatID == chatID && conn.sharedActor.ID != "" && conn.sharedEpoch == controller.Epoch
		generation := conn.bindingGeneration
		conn.stateMu.Unlock()
		if bound && conn.chatRole(chatID) != identity.RoleNone {
			conn.writeSharedProjection(chatID, generation)
		}
		return true
	})
}

func (c *connection) isSharedObserverBinding(chatID string, generation uint64) bool {
	c.stateMu.Lock()
	defer c.stateMu.Unlock()
	return !c.closed.Load() && c.sharedObserver && c.chatID == chatID && c.bindingGeneration == generation
}

func (h *Handler) broadcastSharedQueue(chatID string) {
	if h.cfg.SharedExecution == nil {
		return
	}
	controller, _, _, ok := h.cfg.SharedExecution.Projection(chatID)
	if !ok {
		return
	}
	actions := h.cfg.SharedExecution.Actions(chatID)
	publicActions := make([]map[string]string, 0, len(actions))
	for _, action := range actions {
		publicActions = append(publicActions, map[string]string{
			"actor": action.Actor.ID, "requestId": action.RequestID,
			"state":      string(action.State),
			"mediaCount": strconv.Itoa(len(action.Media)),
		})
	}
	h.conns.Range(func(_, value any) bool {
		conn := value.(*connection)
		conn.stateMu.Lock()
		bound := !conn.closed.Load() && conn.chatID == chatID && conn.sharedActor.ID != "" && conn.sharedEpoch == controller.Epoch
		conn.stateMu.Unlock()
		if bound && conn.chatRole(chatID) != identity.RoleNone {
			_ = conn.writeActivity(map[string]any{"type": "shared.queue", "sessionId": chatID, "actions": publicActions})
		}
		return true
	})
}

func (h *Handler) broadcastSharedController(chatID string, controller session.SharedController) {
	h.conns.Range(func(_, value any) bool {
		conn := value.(*connection)
		var detach func()
		var generation uint64
		conn.stateMu.Lock()
		bound := !conn.closed.Load() && conn.chatID == chatID && conn.sharedActor.ID != ""
		if bound {
			if !conn.sharedObserver {
				detach = conn.detach
				conn.detach, conn.sess = nil, nil
				conn.sharedObserver = true
				conn.bindingGeneration++
				conn.invalidateTodoWatchLocked()
			}
			conn.sharedEpoch = controller.Epoch
			generation = conn.bindingGeneration
		}
		conn.stateMu.Unlock()
		if detach != nil {
			detach()
		}
		if bound && conn.chatRole(chatID) != identity.RoleNone {
			_ = conn.writeActivity(map[string]any{
				"type": "shared.controller", "sessionId": chatID,
				"actor": controller.Actor.ID, "epoch": controller.Epoch,
			})
			conn.writeSharedProjection(chatID, generation)
		}
		return true
	})
}

func (c *connection) sharedChatBound(chatID string) bool {
	if c.bridge.cfg.Store == nil {
		return false
	}
	chat, err := c.bridge.cfg.Store.GetChat(chatID)
	return err == nil && chat.Mode == cursorstore.ChatModeShared
}

func (h *Handler) isSharedChat(chatID string) bool {
	if h.cfg.Store == nil {
		return false
	}
	chat, err := h.cfg.Store.GetChat(chatID)
	return err == nil && chat.Mode == cursorstore.ChatModeShared
}

func frameType(frame wscontract.ClientFrame) string {
	switch typed := frame.(type) {
	case *wscontract.ChatAbortFrame:
		return typed.Type
	case *wscontract.ChatSetFrame:
		return typed.Type
	case *wscontract.ChatCompactFrame:
		return typed.Type
	case *wscontract.ApprovalRespondFrame:
		return typed.Type
	case *wscontract.ApprovalProgressFrame:
		return typed.Type
	default:
		return "shared.action"
	}
}
