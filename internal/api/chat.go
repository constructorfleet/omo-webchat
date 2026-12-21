package api

import (
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

const chatStopTimeout = 10 * time.Second

var newChatStopContext = context.WithTimeout

func (s *Server) prepareChatVersion(_ context.Context, wsID, chatID string) (uint64, error) {
	c, err := s.cursors.GetChat(chatID)
	if err != nil || c.WorkspaceID != wsID {
		return 0, cursorstore.ErrNotFound
	}
	if !cursorstore.IsLaunchableProvider(c.Provider) {
		return 0, wsbridge.ErrUnsupportedProvider
	}
	s.chatLifecycleMu.Lock()
	defer s.chatLifecycleMu.Unlock()
	if s.chatDeleting[chatID] {
		return 0, wsbridge.ErrChatDeleted
	}
	c, err = s.cursors.GetChat(chatID)
	if err != nil || c.WorkspaceID != wsID {
		return 0, cursorstore.ErrNotFound
	}
	if !cursorstore.IsLaunchableProvider(c.Provider) {
		return 0, wsbridge.ErrUnsupportedProvider
	}
	return s.chatLifecycleVersion(chatID), nil
}
func (s *Server) chatLifecycleVersion(id string) uint64 {
	if v, ok := s.chatLifecycleGeneration.Load(id); ok {
		return v.(uint64)
	}
	return 0
}
func (s *Server) bumpChatLifecycleVersion(id string) {
	g := s.chatLifecycleVersion(id) + 1
	s.chatLifecycleGeneration.Store(id, g)
	s.chatLifecycleGenerationFIFO = append(s.chatLifecycleGenerationFIFO, chatLifecycleGenerationRecord{id, g})
	for len(s.chatLifecycleGenerationFIFO) > maxChatLifecycleGenerationRecords {
		old := s.chatLifecycleGenerationFIFO[0]
		s.chatLifecycleGenerationFIFO = s.chatLifecycleGenerationFIFO[1:]
		if v, ok := s.chatLifecycleGeneration.Load(old.chatID); ok && v.(uint64) == old.generation {
			s.chatLifecycleGeneration.Delete(old.chatID)
		}
	}
}

func (s *Server) handleDeleteChat(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("chatId")
	s.chatLifecycleMu.Lock()
	c, err := s.cursors.GetChat(id)
	if err != nil {
		s.chatLifecycleMu.Unlock()
		s.writeStoreError(w, cursorstore.ErrNotFound)
		return
	}
	if s.chatDeleting[id] {
		s.chatLifecycleMu.Unlock()
		writeError(w, http.StatusConflict, "chat deletion is already in progress")
		return
	}
	s.chatDeleting[id] = true
	s.bumpChatLifecycleVersion(id)
	s.chatLifecycleMu.Unlock()
	var auditHooks []projecthooks.DeletionHookOutcome
	recordAudit := func(outcome string) {
		audit := projecthooks.SessionDeletionAudit{
			SessionID: id, WorkspaceID: c.WorkspaceID, Outcome: outcome, Hooks: auditHooks,
		}
		if err := s.recordChatDeletionAudit(context.WithoutCancel(r.Context()), c.WorkspaceID, audit); err != nil {
			s.logger.WarnContext(r.Context(), "chat deletion audit could not be written",
				"workspace_id", c.WorkspaceID, "chat_id", id, "error", err)
		}
	}
	orphanCtx, orphanCancel := context.WithTimeout(context.WithoutCancel(r.Context()), processTerminateTimeout)
	if orphan := s.runOrphanReaper(orphanCtx, c.WorkspaceID, id); orphan != nil {
		auditHooks = append(auditHooks, *orphan)
	}
	orphanCancel()
	ctx, cancel := newChatStopContext(context.Background(), chatStopTimeout)
	if s.manager != nil {
		err = s.manager.StopContext(ctx, id)
	}
	cancel()
	if err != nil {
		s.chatLifecycleMu.Lock()
		delete(s.chatDeleting, id)
		s.chatLifecycleMu.Unlock()
		recordAudit("stop_failed")
		writeError(w, http.StatusInternalServerError, "failed to stop chat")
		return
	}
	if current, lookupErr := s.cursors.GetChat(id); lookupErr == nil {
		c = current
	}
	deleteHookOutcomes, deleteHookErr := s.runChatDeleteHooks(context.WithoutCancel(r.Context()), c)
	auditHooks = append(auditHooks, deleteHookOutcomes...)
	if deleteHookErr != nil {
		s.chatLifecycleMu.Lock()
		delete(s.chatDeleting, id)
		s.chatLifecycleMu.Unlock()
		s.logger.ErrorContext(r.Context(), "chat deletion hook failed", "workspace_id", c.WorkspaceID, "chat_id", id, "error", deleteHookErr)
		recordAudit("blocked")
		writeError(w, http.StatusConflict, "session cleanup failed; chat was retained")
		return
	}
	recordAudit("pending")
	s.chatLifecycleMu.Lock()
	if s.queue != nil {
		err = s.queue.Delete(id)
	}
	if err == nil {
		// Stop may have waited for an acquisition that persisted a replacement
		// cursor. Capture that durable before deleting its only stored owner.
		if current, lookupErr := s.cursors.GetChat(id); lookupErr == nil {
			c = current
		}
		remove := func() error {
			// DeleteChat atomically persists an AutoEnrolled durable tombstone
			// with removal. The StopContext contract above remains unchanged.
			err := s.cursors.DeleteChat(id)
			if errors.Is(err, cursorstore.ErrNotFound) {
				return nil
			}
			return err
		}
		if s.manager != nil {
			err = s.manager.DeleteChatIdentity(id, c.DurableSessionID, remove)
		} else {
			err = remove()
		}
	}
	delete(s.chatDeleting, id)
	s.chatLifecycleMu.Unlock()
	if err != nil && !errors.Is(err, cursorstore.ErrNotFound) {
		recordAudit("delete_failed")
		s.writeStoreError(w, err)
		return
	}
	recordAudit("deleted")
	w.WriteHeader(http.StatusNoContent)
}
func (s *Server) handleRenameChat(w http.ResponseWriter, r *http.Request) {
	var req renameRequest
	if decodeJSON(r, &req) != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeError(w, http.StatusBadRequest, "name is required")
		return
	}
	id := chatFrom(r.Context()).ID
	// Atomic name mutation: an open persisting a new identity between route
	// resolution and this write cannot be clobbered, and any established
	// name clears the placeholder marker.
	if err := s.cursors.UpdateName(id, name, cursorstore.NameSourceUser); err != nil {
		s.writeStoreError(w, err)
		return
	}
	c, err := s.cursors.GetChat(id)
	if err != nil {
		s.writeStoreError(w, err)
		return
	}
	if s.manager != nil {
		s.manager.ApplyChatTitle(id, name)
		if sess, ok := s.manager.Get(id); ok {
			_ = sess.SetSessionName(r.Context(), name)
		}
	}
	writeJSON(w, http.StatusOK, projectChat(c))
}

type providerStatus struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	Binary    string `json:"binary"`
	Available bool   `json:"available"`
}

func (s *Server) handleListProviders(w http.ResponseWriter, r *http.Request) {
	available := true
	if s.cfg.MultiUser {
		principal, ok := auth.PrincipalFrom(r.Context())
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		agentDir, err := s.agentDirForUser(principal.UserID)
		if err == nil {
			var info os.FileInfo
			info, err = os.Stat(agentDir)
			if err == nil && !info.IsDir() {
				err = errors.New("engine agent path is not a directory")
			}
		}
		if err != nil {
			s.logger.Error("reading caller engine provider state failed", "user_id", principal.UserID, "err", err)
			available = false
		}
	}
	writeJSON(w, http.StatusOK, []providerStatus{{ID: "omo", Label: "Omo", Binary: "omo", Available: available}})
}
