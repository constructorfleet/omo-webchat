package wsbridge

import (
	"context"
	"errors"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/sendqueue"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/wscontract"
)

// invokesExtensionCommand reports whether text names a provider extension
// command. omo runs those on prompt immediately, even mid-run, so they skip
// the send queue; skills (/skill:name), prompt templates, and plain text
// become model input and still wait for the run. The name ends at the first
// space, as omo parses it.
func invokesExtensionCommand(ctx context.Context, sess *session.Session, text string) bool {
	if !strings.HasPrefix(text, "/") {
		return false
	}
	name, _, _ := strings.Cut(text[1:], " ")
	if name == "" {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, controlFrameTimeout)
	defer cancel()
	commands, err := sess.Commands(ctx)
	if err != nil {
		return false
	}
	for _, command := range commands {
		if command.Name == name && command.Source == "extension" {
			return true
		}
	}
	return false
}

func (c *connection) handleChatSend(ctx context.Context, workspaceID, chatID string, generation uint64, f *wscontract.ChatSendFrame) {
	op := &chatSendOperation{
		bridge: c.bridge, conn: c, workspaceID: workspaceID, chatID: chatID,
		bindingGeneration: generation, kind: string(f.Run.Kind), message: f.Run.Message, requestID: deref(f.RequestID),
	}
	authorID := c.principal.UserID
	op.message = strings.ReplaceAll(op.message, "⟦from:", "[from:")
	sharedText := op.message
	op.images = make([]map[string]string, len(f.Run.Images))
	sharedMedia := make([]session.SharedMedia, len(f.Run.Images))
	for i, image := range f.Run.Images {
		op.images[i] = map[string]string{"type": "image", "data": image.Data, "mimeType": image.MimeType}
		sharedMedia[i] = session.SharedMedia{Data: image.Data, MimeType: image.MimeType}
	}
	if op.kind != "prompt" && op.kind != "steer" && op.kind != "follow_up" && op.kind != "followUp" {
		c.sendError("bad_frame", "unknown run kind", "chat.send", op.requestID)
		return
	}

	release, err := c.bridge.cfg.Manager.EnterChat(ctx, op.chatID)
	if err != nil {
		if op.bindingCurrent() {
			c.sendSessionError(err, "chat.send", op.requestID)
		}
		return
	}
	// A recovery ahead of this send in the per-chat FIFO may have replaced the
	// provider route without changing the logical socket binding. Refresh the
	// route while revalidating the captured binding generation.
	sess, current := c.sessionForBinding(op.chatID, op.bindingGeneration)
	if !current {
		release()
		return
	}
	if !c.authorizeBoundFrame(workspaceID, generation, "chat.send", f) {
		release()
		return
	}
	run := sess.RunSnapshot()
	backlog := c.bridge.cfg.SendQueue != nil && c.bridge.cfg.SendQueue.HasBacklog(op.chatID)
	if op.kind == "prompt" && (run.Streaming || run.Compacting || backlog) && invokesExtensionCommand(ctx, sess, op.message) {
		op.kind = "command"
	}
	sharedChat := c.sharedChatBound(op.chatID)
	var sharedActor session.SharedActor
	var sharedActionOwned bool
	if sharedChat {
		if c.bridge.cfg.SharedExecution == nil || c.bridge.cfg.SharedActor == nil || op.requestID == "" {
			release()
			c.sendError("shared_action_unavailable", "shared actions require actor-scoped request identity", "chat.send", op.requestID)
			return
		}
		actor, actorErr := c.bridge.cfg.SharedActor(ctx, authorID)
		controller, ok := c.bridge.cfg.SharedExecution.Controller(op.chatID)
		if actorErr != nil || !ok || actor != controller.Actor || c.sharedEpoch != controller.Epoch ||
			sess.SharedActor() != actor || sess.SharedControllerEpoch() != controller.Epoch {
			release()
			c.sendError("shared_controller_required", "only the current shared controller may execute this native route", "chat.send", op.requestID)
			return
		}
		sharedActor = actor
		if op.kind != "steer" && op.kind != "command" && (run.Streaming || run.Compacting || backlog) {
			if _, err := c.bridge.cfg.SharedExecution.EnqueueActionWithMedia(op.chatID, actor, op.requestID, op.kind, sharedText, sharedMedia); err != nil {
				release()
				c.sendSessionError(err, "chat.send", op.requestID)
				return
			}
			release()
			c.sendAck("chat.send", op.requestID)
			c.bridge.broadcastSharedQueue(op.chatID)
			return
		}
		action, created, err := c.bridge.cfg.SharedExecution.BeginActionWithMedia(op.chatID, actor, op.requestID, op.kind, sharedText, sharedMedia)
		if err != nil {
			release()
			c.sendSessionError(err, "chat.send", op.requestID)
			return
		}
		switch action.State {
		case session.SharedActionCancelled:
			release()
			c.sendError("shared_action_revoked", "shared action was revoked before dispatch", "chat.send", op.requestID)
			return
		case session.SharedActionUncertain:
			release()
			c.sendError("shared_action_uncertain", "shared action delivery is uncertain and will not be replayed", "chat.send", op.requestID)
			return
		case session.SharedActionSettled, session.SharedActionDispatched:
			if !created {
				release()
				c.sendAck("chat.send", op.requestID)
				return
			}
		case session.SharedActionQueued:
			if _, err := c.bridge.cfg.SharedExecution.DispatchAction(op.chatID, controller, actor, op.requestID); err != nil {
				release()
				c.sendSessionError(err, "chat.send", op.requestID)
				return
			}
		}
		sharedActionOwned = true
	}
	if op.kind != "steer" && op.kind != "command" && (run.Streaming || run.Compacting || backlog) && c.bridge.cfg.SendQueue != nil {
		if sharedChat {
			// Shared actions were already recorded in the actor-scoped queue
			// above; never route them through the private single-owner queue.
			release()
			c.sendAck("chat.send", op.requestID)
			return
		}
		if prior, duplicate := sess.SendOperationResult(op.requestID); duplicate {
			release()
			if prior != nil {
				c.sendSessionError(prior, "chat.send", op.requestID)
			} else {
				c.sendAck("chat.send", op.requestID)
			}
			return
		}
		_, _, err := c.bridge.cfg.SendQueue.Append(op.chatID, sendqueue.Item{
			Text: op.message, Images: op.images, RequestID: op.requestID, AuthorID: authorID,
		})
		if err != nil {
			release()
			c.sendError("persist_failed", err.Error(), "chat.send", op.requestID)
			return
		}
		release()
		c.sendAck("chat.send", op.requestID)
		c.bridge.publishQueue(op.chatID, sess)
		if backlog && !run.Streaming && !run.Compacting {
			c.bridge.scheduleIdleDrain(op.chatID, sess)
		}
		return
	}
	if promptAuthor := c.bridge.cfg.PromptAuthor; promptAuthor != nil && op.kind != "command" {
		if user, memberCount, ok := promptAuthor(authorID, workspaceID); ok {
			op.message = promptEnvelope(op.message, user, memberCount)
		}
	}
	if sharedChat {
		op.message = sess.SanitizeSharedText(op.message)
		sharedText = sess.SanitizeSharedText(sharedText)
	}
	err = op.send(ctx, sess, func(completionErr error) {
		if sharedChat && sharedActionOwned {
			if completionErr == nil {
				if settleErr := c.bridge.cfg.SharedExecution.SettleAction(op.chatID, sharedActor, op.requestID); settleErr != nil {
					c.logger().Error("settling shared action", "chat_id", op.chatID, "request_id", op.requestID, "error", settleErr)
				} else {
					c.bridge.scheduleSharedActionDispatch(op.chatID)
				}
			} else {
				if uncertainErr := c.bridge.cfg.SharedExecution.MarkActionUncertain(op.chatID, sharedActor, op.requestID); uncertainErr != nil {
					c.logger().Error("recording uncertain shared action", "chat_id", op.chatID, "request_id", op.requestID, "error", uncertainErr)
				}
			}
			c.bridge.broadcastSharedQueue(op.chatID)
		}
		if errors.Is(completionErr, session.ErrSendOutcomeUnknown) {
			// The frame was written and the outcome was lost with the transport
			// epoch: the provider may still apply the original request, so an
			// automatic resend could duplicate the prompt. Withhold the outcome —
			// the operation stays admitted in the request-ID ledger, and an
			// explicit client replay with the same request ID deduplicates
			// against it instead of reaching the provider again.
			return
		}
		if isResumableSendError(completionErr) {
			op.enqueueRecovery(sess, true, completionErr)
			return
		}
		sess.CompleteDetachedSend(op.requestID, completionErr)
	})
	if isResumableSendError(err) {
		if sharedChat && sharedActionOwned {
			if uncertainErr := c.bridge.cfg.SharedExecution.MarkActionUncertain(op.chatID, sharedActor, op.requestID); uncertainErr != nil {
				c.logger().Error("recording uncertain shared action", "chat_id", op.chatID, "request_id", op.requestID, "error", uncertainErr)
			}
		}
		op.enqueueRecovery(sess, false, err)
		release()
		return
	}
	if sharedChat && sharedActionOwned {
		if err != nil {
			if uncertainErr := c.bridge.cfg.SharedExecution.MarkActionUncertain(op.chatID, sharedActor, op.requestID); uncertainErr != nil {
				c.logger().Error("recording failed shared action", "chat_id", op.chatID, "request_id", op.requestID, "error", uncertainErr)
			}
		} else {
			if queueErr := sess.QueueSharedMessage(session.SharedMessage{Actor: sharedActor.ID, Role: "user", Text: sharedText, Media: sharedMedia}); queueErr != nil {
				if uncertainErr := c.bridge.cfg.SharedExecution.MarkActionUncertain(op.chatID, sharedActor, op.requestID); uncertainErr != nil {
					c.logger().Error("recording shared message failure", "chat_id", op.chatID, "request_id", op.requestID, "error", uncertainErr)
				}
				release()
				c.sendSessionError(queueErr, "chat.send", op.requestID)
				return
			}
		}
	}
	release()
	if err != nil {
		if op.bindingCurrent() {
			c.sendSessionError(err, "chat.send", op.requestID)
		}
	} else if op.requestID != "" && op.bindingCurrent() {
		c.sendAck("chat.send", op.requestID)
	}
}
