package api

import (
	"errors"
	"net/http"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
)

type turnDisplayScopeResponse struct {
	Modes             cursorstore.TurnDisplaySettings                   `json:"modes"`
	Resolved          map[cursorstore.TurnBlockType]resolvedTurnDisplay `json:"resolved"`
	InheritedResolved map[cursorstore.TurnBlockType]resolvedTurnDisplay `json:"inheritedResolved"`
}

type resolvedTurnDisplay struct {
	Mode   cursorstore.TurnDisplayMode `json:"mode"`
	Source string                      `json:"source"`
}

type chatTurnDisplayResponse struct {
	User              cursorstore.TurnDisplaySettings                   `json:"user"`
	Project           cursorstore.TurnDisplaySettings                   `json:"project"`
	Conversation      cursorstore.TurnDisplaySettings                   `json:"conversation"`
	Resolved          map[cursorstore.TurnBlockType]resolvedTurnDisplay `json:"resolved"`
	InheritedResolved map[cursorstore.TurnBlockType]resolvedTurnDisplay `json:"inheritedResolved"`
}

type turnDisplayPatchRequest struct {
	Modes cursorstore.TurnDisplayPatch `json:"modes"`
}

var turnDisplayBlocks = [...]cursorstore.TurnBlockType{
	cursorstore.TurnBlockThinking,
	cursorstore.TurnBlockTools,
	cursorstore.TurnBlockSubagents,
	cursorstore.TurnBlockSummaries,
	cursorstore.TurnBlockHooks,
	cursorstore.TurnBlockAnswers,
}

func (s *Server) handleGetUserTurnDisplay(w http.ResponseWriter, r *http.Request) {
	principal, _ := auth.PrincipalFrom(r.Context())
	user := s.cursors.UserTurnDisplay(principal.UserID)
	writeJSON(w, http.StatusOK, turnDisplayScopeResponse{
		Modes: user,
		Resolved: resolveTurnDisplay(
			user, cursorstore.TurnDisplaySettings{}, cursorstore.TurnDisplaySettings{},
		),
		InheritedResolved: resolveTurnDisplay(
			cursorstore.TurnDisplaySettings{}, cursorstore.TurnDisplaySettings{},
			cursorstore.TurnDisplaySettings{},
		),
	})
}

func (s *Server) handlePatchUserTurnDisplay(w http.ResponseWriter, r *http.Request) {
	var body turnDisplayPatchRequest
	if err := decodeJSON(r, &body); err != nil || body.Modes == nil {
		writeError(w, http.StatusBadRequest, "invalid turn display settings")
		return
	}
	principal, _ := auth.PrincipalFrom(r.Context())
	if err := s.cursors.PatchUserTurnDisplay(principal.UserID, body.Modes); err != nil {
		s.writeTurnDisplayError(w, err)
		return
	}
	user := s.cursors.UserTurnDisplay(principal.UserID)
	writeJSON(w, http.StatusOK, turnDisplayScopeResponse{
		Modes: user,
		Resolved: resolveTurnDisplay(
			user, cursorstore.TurnDisplaySettings{}, cursorstore.TurnDisplaySettings{},
		),
		InheritedResolved: resolveTurnDisplay(
			cursorstore.TurnDisplaySettings{}, cursorstore.TurnDisplaySettings{},
			cursorstore.TurnDisplaySettings{},
		),
	})
}

func (s *Server) handleGetProjectTurnDisplay(w http.ResponseWriter, r *http.Request) {
	principal, _ := auth.PrincipalFrom(r.Context())
	projectID := projectFrom(r.Context()).workspace.ID
	inherited := s.cursors.UserTurnDisplay(principal.UserID)
	project := s.cursors.ProjectTurnDisplay(projectID)
	writeJSON(w, http.StatusOK, turnDisplayScopeResponse{
		Modes: project,
		Resolved: resolveTurnDisplay(
			inherited, project, cursorstore.TurnDisplaySettings{},
		),
		InheritedResolved: resolveTurnDisplay(
			inherited, cursorstore.TurnDisplaySettings{}, cursorstore.TurnDisplaySettings{},
		),
	})
}

func (s *Server) handlePatchProjectTurnDisplay(w http.ResponseWriter, r *http.Request) {
	var body turnDisplayPatchRequest
	if err := decodeJSON(r, &body); err != nil || body.Modes == nil {
		writeError(w, http.StatusBadRequest, "invalid turn display settings")
		return
	}
	projectID := projectFrom(r.Context()).workspace.ID
	if err := s.cursors.PatchProjectTurnDisplay(projectID, body.Modes); err != nil {
		s.writeTurnDisplayError(w, err)
		return
	}
	principal, _ := auth.PrincipalFrom(r.Context())
	inherited := s.cursors.UserTurnDisplay(principal.UserID)
	project := s.cursors.ProjectTurnDisplay(projectID)
	writeJSON(w, http.StatusOK, turnDisplayScopeResponse{
		Modes: project,
		Resolved: resolveTurnDisplay(
			inherited, project, cursorstore.TurnDisplaySettings{},
		),
		InheritedResolved: resolveTurnDisplay(
			inherited, cursorstore.TurnDisplaySettings{}, cursorstore.TurnDisplaySettings{},
		),
	})
}

func (s *Server) handleGetChatTurnDisplay(w http.ResponseWriter, r *http.Request) {
	principal, _ := auth.PrincipalFrom(r.Context())
	projectID := projectFrom(r.Context()).workspace.ID
	chat := chatFrom(r.Context())
	user := s.cursors.UserTurnDisplay(principal.UserID)
	project := s.cursors.ProjectTurnDisplay(projectID)
	writeJSON(w, http.StatusOK, chatTurnDisplayResponse{
		User: user, Project: project, Conversation: chat.TurnDisplay,
		Resolved: resolveTurnDisplay(user, project, chat.TurnDisplay),
		InheritedResolved: resolveTurnDisplay(
			user, project, cursorstore.TurnDisplaySettings{},
		),
	})
}

func (s *Server) handlePatchChatTurnDisplay(w http.ResponseWriter, r *http.Request) {
	var body turnDisplayPatchRequest
	if err := decodeJSON(r, &body); err != nil || body.Modes == nil {
		writeError(w, http.StatusBadRequest, "invalid turn display settings")
		return
	}
	chat := chatFrom(r.Context())
	if err := s.cursors.PatchChatTurnDisplay(chat.ID, body.Modes); err != nil {
		s.writeTurnDisplayError(w, err)
		return
	}
	principal, _ := auth.PrincipalFrom(r.Context())
	projectID := projectFrom(r.Context()).workspace.ID
	updated, err := s.cursors.GetChat(chat.ID)
	if err != nil {
		s.writeStoreError(w, err)
		return
	}
	user := s.cursors.UserTurnDisplay(principal.UserID)
	project := s.cursors.ProjectTurnDisplay(projectID)
	writeJSON(w, http.StatusOK, chatTurnDisplayResponse{
		User: user, Project: project, Conversation: updated.TurnDisplay,
		Resolved: resolveTurnDisplay(user, project, updated.TurnDisplay),
		InheritedResolved: resolveTurnDisplay(
			user, project, cursorstore.TurnDisplaySettings{},
		),
	})
}

func (s *Server) writeTurnDisplayError(w http.ResponseWriter, err error) {
	if errors.Is(err, cursorstore.ErrInvalidTurnDisplay) {
		writeError(w, http.StatusBadRequest, "invalid turn display settings")
		return
	}
	s.writeStoreError(w, err)
}

func resolveTurnDisplay(
	user, project, conversation cursorstore.TurnDisplaySettings,
) map[cursorstore.TurnBlockType]resolvedTurnDisplay {
	resolved := make(map[cursorstore.TurnBlockType]resolvedTurnDisplay, len(turnDisplayBlocks))
	for _, block := range turnDisplayBlocks {
		mode, ok := conversation.Mode(block)
		source := "conversation"
		if !ok {
			mode, ok = project.Mode(block)
			source = "project"
		}
		if !ok {
			mode, ok = user.Mode(block)
			source = "user"
		}
		if !ok {
			mode = cursorstore.TurnDisplayCollapsed
			source = "default"
		}
		resolved[block] = resolvedTurnDisplay{Mode: mode, Source: source}
	}
	return resolved
}
