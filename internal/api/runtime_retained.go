package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"strconv"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

var (
	errRuntimePreviewStale    = errors.New("runtime cleanup preview is stale")
	errRuntimeLivenessUnknown = errors.New("runtime cleanup liveness is unknown")
	errRuntimeDiscardRequired = errors.New("runtime cleanup requires explicit discard")
	errRuntimeCannotDiscard   = errors.New("runtime state cannot be stopped safely")
	errRuntimeQueuePending    = errors.New("runtime cleanup has browser-queued messages")
)

type retainedRuntimeItem struct {
	workspaceruntime.RetainedWork
	LivenessKnown bool `json:"livenessKnown"`
}

func runtimePreviewRevision(workRevision string, active bool, lifecycleVersion, sessionEpoch, sessionSeq uint64, chat cursorstore.Chat) string {
	binding := fmt.Sprintf("%s\x00%s\x00%s\x00%s\x00%s\x00%s\x00%s\x00%s\x00%d",
		chat.ID, chat.WorkspaceID, chat.Mode, chat.CreatedBy, chat.EngineOwner, chat.CWD,
		chat.SessionFile, chat.DurableSessionID, chat.LastUsedAt)
	sum := sha256.Sum256([]byte(fmt.Sprintf("%s\x00%t\x00%d\x00%d\x00%d\x00%s",
		workRevision, active, lifecycleVersion, sessionEpoch, sessionSeq, binding)))
	return hex.EncodeToString(sum[:])
}

func (s *Server) runtimeCleanupState(chatID string, inFlight bool) (session.ChatCleanupState, bool) {
	if s.manager == nil || s.queue == nil {
		return session.ChatCleanupState{}, false
	}
	chat, err := s.cursors.GetChat(chatID)
	if err != nil {
		return session.ChatCleanupState{}, false
	}
	var state session.ChatCleanupState
	if inFlight {
		state = s.manager.ChatCleanupStateInFlight(chatID, chat.DurableSessionID, chat.SessionFile)
	} else {
		state = s.manager.ChatCleanupState(chatID, chat.DurableSessionID, chat.SessionFile)
	}
	queued := s.queue.HasBacklog(chatID)
	if queued {
		state.Known = true
		state.Quiescent = false
		state.Discardable = false
	}
	return state, queued
}

func (s *Server) handleListRetainedRuntime(w http.ResponseWriter, r *http.Request) {
	if s.runtimes == nil {
		writeError(w, http.StatusServiceUnavailable, "workspace runtime unavailable")
		return
	}
	principal, ok := auth.PrincipalFrom(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	active := func(chatID string) bool {
		state, _ := s.runtimeCleanupState(chatID, false)
		return !state.Known || !state.Quiescent
	}
	items, err := s.runtimes.Retained(r.Context(), principal.UserID, active)
	if err != nil {
		if admission := unsupportedWorkspaceRuntime(err); admission != nil {
			writeChatAdmissionError(w, admission)
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to inspect retained work")
		return
	}
	visible := make([]retainedRuntimeItem, 0, len(items))
	for _, item := range items {
		chat, err := s.cursors.GetChat(item.Record.Profile.ChatID)
		if err != nil || chat.Mode != cursorstore.ChatModeIsolated || chat.AccessOwner(s.singleUser()) != principal.UserID ||
			s.chatRole(principal.UserID, chat) == identity.RoleNone {
			continue
		}
		var state session.ChatCleanupState
		active := false
		livenessKnown := item.Retired
		if !item.Retired {
			state, _ = s.runtimeCleanupState(chat.ID, false)
			livenessKnown = state.Known
			active = !state.Known || !state.Quiescent
			if !state.Known && item.Reason == "active session requires explicit discard" {
				item.Reason = "session liveness could not be verified"
			}
		}
		item.Active = active
		item.Eligible = item.Eligible && !active
		item.Revision = runtimePreviewRevision(item.Revision, active, s.chatLifecycleVersion(chat.ID),
			state.LifecycleEpoch, state.LifecycleSeq, chat)
		visible = append(visible, retainedRuntimeItem{
			RetainedWork:  item,
			LivenessKnown: livenessKnown,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": visible})
}

func (s *Server) handleCleanupRuntime(w http.ResponseWriter, r *http.Request) {
	if s.runtimes == nil {
		writeError(w, http.StatusServiceUnavailable, "workspace runtime unavailable")
		return
	}
	principal, ok := auth.PrincipalFrom(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	var request struct {
		Revision string `json:"revision"`
		Discard  bool   `json:"discard"`
	}
	if decodeJSON(r, &request) != nil || request.Revision == "" {
		writeError(w, http.StatusBadRequest, "runtime revision is required")
		return
	}
	id := r.PathValue("chatId")
	chat, err := s.cursors.GetChat(id)
	if err != nil || chat.AccessOwner(s.singleUser()) != principal.UserID || chat.Mode != cursorstore.ChatModeIsolated {
		writeError(w, http.StatusNotFound, "chat not found")
		return
	}
	if s.chatRole(principal.UserID, chat) == identity.RoleNone {
		writeError(w, http.StatusNotFound, "chat not found")
		return
	}
	if s.manager == nil {
		writeError(w, http.StatusConflict, "chat liveness could not be verified")
		return
	}
	items, err := s.runtimes.Retained(r.Context(), principal.UserID, func(chatID string) bool {
		state, _ := s.runtimeCleanupState(chatID, false)
		return !state.Known || !state.Quiescent
	})
	if err != nil {
		if admission := unsupportedWorkspaceRuntime(err); admission != nil {
			writeChatAdmissionError(w, admission)
			return
		}
		writeError(w, http.StatusInternalServerError, "failed to inspect retained work")
		return
	}
	var preview *workspaceruntime.RetainedWork
	for i := range items {
		if items[i].Record.Profile.ChatID == id {
			preview = &items[i]
			break
		}
	}
	previewVersion := s.chatLifecycleVersion(id)
	state, queued := s.runtimeCleanupState(id, false)
	if !state.Known {
		writeError(w, http.StatusConflict, "chat liveness could not be verified")
		return
	}
	active := !state.Quiescent
	if preview == nil || runtimePreviewRevision(preview.Revision, active, previewVersion,
		state.LifecycleEpoch, state.LifecycleSeq, chat) != request.Revision {
		writeError(w, http.StatusConflict, "runtime preview is stale")
		return
	}
	if queued {
		writeError(w, http.StatusConflict, "queued messages must be resolved before cleanup")
		return
	}
	if !preview.CleanupSafe {
		writeError(w, http.StatusConflict, "runtime contains retained work")
		return
	}
	if active && !request.Discard {
		writeError(w, http.StatusConflict, "active work requires explicit discard confirmation")
		return
	}
	s.chatLifecycleMu.Lock()
	current, currentErr := s.cursors.GetChat(id)
	if s.chatDeleting[id] || currentErr != nil || !sameRuntimeChatBinding(chat, current) || s.chatLifecycleVersion(id) != previewVersion {
		s.chatLifecycleMu.Unlock()
		writeError(w, http.StatusConflict, "runtime preview is stale")
		return
	}
	s.chatDeleting[id] = true
	s.bumpChatLifecycleVersion(id)
	cleanupVersion := s.chatLifecycleVersion(id)
	s.chatLifecycleMu.Unlock()
	defer func() {
		s.chatLifecycleMu.Lock()
		delete(s.chatDeleting, id)
		s.chatLifecycleMu.Unlock()
	}()
	ctx, cancel := newChatStopContext(context.Background(), chatStopTimeout)
	defer cancel()
	err = s.manager.StopAndMutateGuardedContext(ctx, id, func() error {
		current, err := s.cursors.GetChat(id)
		if err != nil || !sameRuntimeChatBinding(chat, current) || s.chatLifecycleVersion(id) != cleanupVersion {
			return errRuntimePreviewStale
		}
		state, queued := s.runtimeCleanupState(id, true)
		if !state.Known {
			return errRuntimeLivenessUnknown
		}
		if runtimePreviewRevision(preview.Revision, !state.Quiescent, previewVersion,
			state.LifecycleEpoch, state.LifecycleSeq, current) != request.Revision {
			return errRuntimePreviewStale
		}
		if queued {
			return errRuntimeQueuePending
		}
		if !state.Quiescent && !request.Discard {
			return errRuntimeDiscardRequired
		}
		if !state.Quiescent && !state.Discardable {
			return errRuntimeCannotDiscard
		}
		return nil
	}, func() error {
		current, err := s.cursors.GetChat(id)
		if err != nil || !sameRuntimeChatBinding(chat, current) || s.chatLifecycleVersion(id) != cleanupVersion {
			return errRuntimePreviewStale
		}
		if s.queue == nil || s.queue.HasBacklog(id) {
			return errRuntimeQueuePending
		}
		if !s.manager.ChatQuiescentAfterStopInFlight(id) {
			return session.ErrChatCleanupNotQuiescent
		}
		ownerKey := "local"
		if s.cfg.MultiUser {
			account, found := s.identities.Account(principal.UserID)
			if !found || !account.Provisioned || account.Locked {
				return errors.New("runtime account unavailable")
			}
			ownerKey = account.Username + "-" + strconv.Itoa(account.UID)
		}
		return s.runtimes.Cleanup(ctx, id, ownerKey, preview.Revision)
	})
	if err != nil {
		switch {
		case errors.Is(err, errRuntimePreviewStale):
			writeError(w, http.StatusConflict, "runtime preview is stale")
		case errors.Is(err, errRuntimeLivenessUnknown):
			writeError(w, http.StatusConflict, "chat liveness could not be verified")
		case errors.Is(err, errRuntimeDiscardRequired):
			writeError(w, http.StatusConflict, "active work requires explicit discard confirmation")
		case errors.Is(err, errRuntimeQueuePending):
			writeError(w, http.StatusConflict, "queued messages must be resolved before cleanup")
		default:
			writeError(w, http.StatusConflict, "chat could not be stopped safely or runtime contains retained work")
		}
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func sameRuntimeChatBinding(a, b cursorstore.Chat) bool {
	return a.ID == b.ID && a.WorkspaceID == b.WorkspaceID && a.Mode == b.Mode &&
		a.CreatedBy == b.CreatedBy && a.EngineOwner == b.EngineOwner && a.CWD == b.CWD &&
		a.SessionFile == b.SessionFile && a.DurableSessionID == b.DurableSessionID && a.LastUsedAt == b.LastUsedAt
}
