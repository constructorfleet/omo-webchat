package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

const chatStopTimeout = 10 * time.Second

var newChatStopContext = context.WithTimeout

type createChatRequest struct {
	Name                   string               `json:"name"`
	Provider               string               `json:"provider"`
	Mode                   cursorstore.ChatMode `json:"mode"`
	RejectedResumeIdentity *json.RawMessage     `json:"resumeIdentity"`
}

func (s *Server) handleCreateChat(w http.ResponseWriter, r *http.Request) {
	ws := projectFrom(r.Context()).workspace
	if s.blockUntilProjectReady(w, ws.ID) {
		return
	}
	var req createChatRequest
	if decodeJSON(r, &req) != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.RejectedResumeIdentity != nil {
		writeError(w, http.StatusBadRequest, "resumeIdentity is opened from the workspace session catalog")
		return
	}
	provider := strings.TrimSpace(req.Provider)
	if provider != "" && provider != "omo" && provider != "senpi" {
		writeError(w, http.StatusBadRequest, "provider must be omo")
		return
	}
	principal, _ := auth.PrincipalFrom(r.Context())
	mode := req.Mode
	switch mode {
	case cursorstore.ChatModeUnclassified:
		mode = cursorstore.ChatModeIsolated
	case cursorstore.ChatModeIsolated:
	case cursorstore.ChatModeShared:
		if err := s.sharedAdmissionError(principal.UserID, ws.ID); err != nil {
			writeChatAdmissionError(w, err)
			return
		}
	default:
		writeError(w, http.StatusBadRequest, "mode must be isolated or shared")
		return
	}
	name := strings.TrimSpace(req.Name)
	placeholder := name == ""
	if placeholder {
		name = s.defaultChatName(ws)
	}
	id, err := newID("chat-")
	if err != nil {
		s.writeStoreError(w, err)
		return
	}
	creator := principal.UserID
	if s.singleUser() {
		creator = "local"
	}
	c := cursorstore.Chat{ID: id, WorkspaceID: ws.ID, CreatedBy: creator, Mode: mode, CWD: ws.Path, Name: name, NameSource: cursorstore.NameSourceAuto, TitleIsPlaceholder: placeholder, CreatedAt: time.Now().UnixMilli()}
	runtimeCtx := r.Context()
	var sharedActor session.SharedActor
	if mode == cursorstore.ChatModeShared {
		sharedActor, err = s.sharedActor(creator)
		if err != nil {
			writeChatAdmissionError(w, &wsbridge.ChatAdmissionError{Code: "requires_multi_user", Message: "Shared execution requires an active actor-owned engine."})
			return
		}
		runtimeCtx = session.WithSharedActorContext(runtimeCtx, sharedActor)
	}
	if s.runtimes != nil && (s.singleUser() || s.cfg.MultiUser) {
		runtime, err := s.ensureChatRuntime(runtimeCtx, c)
		if err != nil {
			if admission := unsupportedWorkspaceRuntime(err); admission != nil {
				writeChatAdmissionError(w, admission)
				return
			}
			s.writeStoreError(w, err)
			return
		}
		c.CWD = runtime.CWD()
	}
	if err = s.cursors.SaveChat(c); err != nil {
		s.writeStoreError(w, err)
		return
	}
	if mode == cursorstore.ChatModeShared {
		if _, err := s.sharedExecution.Admit(c.ID, sharedActor, true); err != nil {
			s.writeStoreError(w, err)
			return
		}
	}
	writeJSON(w, http.StatusCreated, struct {
		chatResponse
		projecthooks.Result
	}{projectChat(c), s.runNewSessionHooks(r.Context(), ws)})
}

func (s *Server) defaultChatName(ws cursorstore.Workspace) string {
	base := filepath.Base(filepath.Clean(ws.Path))
	if base == "" || base == "." || base == string(filepath.Separator) {
		base = "chat"
	}
	taken := map[string]bool{}
	for _, c := range s.cursors.ListChats(ws.ID) {
		taken[c.Name] = true
	}
	for i := 1; i <= 1000; i++ {
		n := base + "-" + itoa(i)
		if !taken[n] {
			return n
		}
	}
	return "chat"
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	b := [20]byte{}
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	return string(b[i:])
}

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
	ctx, cancel := newChatStopContext(context.Background(), chatStopTimeout)
	if s.manager != nil {
		err = s.manager.StopContext(ctx, id)
	}
	cancel()
	if err != nil {
		s.chatLifecycleMu.Lock()
		delete(s.chatDeleting, id)
		s.chatLifecycleMu.Unlock()
		writeError(w, http.StatusInternalServerError, "failed to stop chat")
		return
	}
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
		s.writeStoreError(w, err)
		return
	}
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
		switch c.Mode {
		case cursorstore.ChatModeIsolated:
			if s.admitChat(principalFromRequest(r).UserID, id) == nil {
				if sess, ok := s.manager.Get(id); ok {
					if err := sess.SetSessionName(r.Context(), name); err != nil {
						s.logger.Warn("updating native chat title failed", "chat_id", id, "err", err)
					}
				}
			}
		case cursorstore.ChatModeUnclassified, cursorstore.ChatModeShared:
			// Catalog metadata must not mutate legacy/shared native history.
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
