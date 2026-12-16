package api

import (
	"net/http"
	"sort"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

type legacySessionCandidate struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	RecencyMs int64  `json:"recencyMs"`
}

func (s *Server) handleListLegacyWorkspaceSessions(w http.ResponseWriter, r *http.Request) {
	workspace := projectFrom(r.Context()).workspace
	principal, ok := auth.PrincipalFrom(r.Context())
	if !ok {
		writeError(w, http.StatusUnauthorized, "authentication required")
		return
	}
	if !s.cfg.MultiUser && !s.singleUser() {
		writeChatAdmissionError(w, &wsbridge.ChatAdmissionError{
			Code:    "requires_multi_user",
			Message: "Legacy session selection across identities requires --multi-user.",
		})
		return
	}
	agentDir, err := s.agentDirForUser(principal.UserID)
	if err != nil {
		s.logger.Error("resolving legacy session catalog agent directory failed", "user_id", principal.UserID, "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
		return
	}
	disk, err := listDiskSessions(agentDir, workspace.Path)
	if err != nil {
		s.logger.Error("reading legacy session catalog failed", "workspace_id", workspace.ID, "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
		return
	}
	stored := s.cursors.ListChats(workspace.ID)
	items := make([]legacySessionCandidate, 0, len(disk))
	for _, candidate := range disk {
		bound := false
		for _, chat := range stored {
			if sessionMatchesChat(candidate, chat) {
				bound = true
				break
			}
		}
		if !bound {
			items = append(items, legacySessionCandidate{ID: candidate.ID, Name: candidate.Name, RecencyMs: candidate.RecencyMs})
		}
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].RecencyMs != items[j].RecencyMs {
			return items[i].RecencyMs > items[j].RecencyMs
		}
		return items[i].ID < items[j].ID
	})
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}
