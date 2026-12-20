package api

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/projecthooks"
)

type createChatRequest struct {
	Name                   string           `json:"name"`
	Provider               string           `json:"provider"`
	RejectedResumeIdentity *json.RawMessage `json:"resumeIdentity"`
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
	principal, _ := auth.PrincipalFrom(r.Context())
	chat := cursorstore.Chat{
		ID: id, WorkspaceID: ws.ID, CreatedBy: principal.UserID, CWD: ws.Path,
		Name: name, NameSource: cursorstore.NameSourceAuto, TitleIsPlaceholder: placeholder,
		CreatedAt: time.Now().UnixMilli(),
	}
	var worktree projecthooks.WorktreeResult
	if slices.Contains(s.cursors.ProjectHooks(ws.ID), "worktree-init") {
		worktree, err = s.createProjectWorktree(r.Context(), ws, id)
		if err != nil {
			s.writeProjectWorktreeError(w, r, ws.ID, err)
			return
		}
		chat.CWD = worktree.Path
	}
	if err = s.cursors.SaveChat(chat); err != nil {
		if worktree.Created {
			cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), projecthooks.WorktreeTimeout)
			if cleanupErr := s.removeProjectWorktree(cleanupCtx, ws, id); cleanupErr != nil {
				s.logger.ErrorContext(cleanupCtx, "failed to remove unpersisted project worktree", "workspace_id", ws.ID, "chat_id", id, "error", cleanupErr)
			}
			cancel()
		}
		s.writeStoreError(w, err)
		return
	}
	// Run once after persistence, not on each lazy engine open or reconnect.
	writeJSON(w, http.StatusCreated, struct {
		chatResponse
		projecthooks.Result
	}{projectChat(chat), s.runNewSessionHooks(r.Context(), ws)})
}

func (s *Server) defaultChatName(ws cursorstore.Workspace) string {
	base := filepath.Base(filepath.Clean(ws.Path))
	if base == "" || base == "." || base == string(filepath.Separator) {
		base = "chat"
	}
	taken := map[string]bool{}
	for _, chat := range s.cursors.ListChats(ws.ID) {
		taken[chat.Name] = true
	}
	for i := 1; i <= 1000; i++ {
		name := base + "-" + itoa(i)
		if !taken[name] {
			return name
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
