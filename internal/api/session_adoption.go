package api

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/adoptcopy"
	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

type adoptWorkspaceSessionRequest struct {
	ID             string               `json:"id"`
	Name           string               `json:"name"`
	ResumeIdentity string               `json:"resumeIdentity"`
	Mode           cursorstore.ChatMode `json:"mode"`
}

type openWorkspaceSessionRequest struct {
	ID             string               `json:"id"`
	Name           string               `json:"name"`
	ResumeIdentity string               `json:"resumeIdentity"`
	Force          bool                 `json:"force"`
	Mode           cursorstore.ChatMode `json:"mode"`
}

type sessionActivity struct {
	SizeDelta      int64
	MtimeDeltaNano int64
	Changed        bool
}

type sessionActiveResponse struct {
	State          string `json:"state"`
	SizeDelta      int64  `json:"sizeDelta"`
	MtimeDeltaNano int64  `json:"mtimeDeltaNano"`
}

type sessionActivityCheck func(context.Context, string, time.Duration) (sessionActivity, error)

const takeoverActivityWindow = 250 * time.Millisecond

type adoptionErrorResponse struct {
	Error string         `json:"error"`
	Code  adoptcopy.Kind `json:"code"`
}

var (
	saveAdoptedChat = func(store *cursorstore.Store, chat cursorstore.Chat) error {
		return store.SaveChat(chat)
	}
	afterAdoptionInvalidated = func(string) {}
)

// handleAdoptWorkspaceSession resolves only rows in the workspace's discovered
// catalog. The source is passed solely to adoptcopy's read-only copy workflow;
// the resulting owned path is the only path persisted as the chat identity.
func (s *Server) handleAdoptWorkspaceSession(w http.ResponseWriter, r *http.Request) {
	ws := projectFrom(r.Context()).workspace
	principal, _ := auth.PrincipalFrom(r.Context())
	agentDir, err := s.agentDirForUser(principal.UserID)
	if err != nil {
		s.logger.Error("resolving session adoption agent directory failed", "user_id", principal.UserID, "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
		return
	}
	var req adoptWorkspaceSessionRequest
	if decodeJSON(r, &req) != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.Mode != cursorstore.ChatModeIsolated {
		writeChatAdmissionError(w, &wsbridge.ChatAdmissionError{Code: "runtime_mode_required", Message: "Choose Continue privately to fork legacy history into this workspace's private session storage."})
		return
	}

	s.adoptionMu.Lock()
	defer s.adoptionMu.Unlock()

	source, ok, err := findDiskSession(agentDir, ws.Path, strings.TrimSpace(req.ID), strings.TrimSpace(req.ResumeIdentity))
	if err != nil {
		s.logger.Error("reading session adoption catalog failed", "workspace_id", ws.ID, "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
		return
	}
	if !ok {
		writeError(w, http.StatusBadRequest, "session does not belong to workspace catalog")
		return
	}
	var existing *cursorstore.Chat
	for _, candidate := range s.cursors.ListChats(ws.ID) {
		candidate := candidate
		if sessionMatchesChat(source, candidate) && s.chatRole(principal.UserID, candidate) == identity.RoleNone {
			s.writeStoreError(w, cursorstore.ErrNotFound)
			return
		}
		if existing == nil && sessionMatchesChat(source, candidate) {
			existing = &candidate
		}
	}

	if existing != nil {
		chat, transitionErr := s.adoptExistingChat(r, *existing, source)
		if transitionErr != nil {
			s.writeAdoptionTransitionError(w, transitionErr)
			return
		}
		writeJSON(w, http.StatusOK, projectChat(chat))
		return
	}

	name := strings.TrimSpace(req.Name)
	fileName, established := source.Name, source.NameEstablished
	if established || name == "" {
		name = fileName
	}
	if name == "" {
		name = s.defaultChatName(ws)
	}
	id, err := newID("chat-")
	if err != nil {
		s.writeStoreError(w, err)
		return
	}
	draft := cursorstore.Chat{
		ID: id, WorkspaceID: ws.ID, CreatedBy: principal.UserID, CWD: ws.Path,
		Mode: cursorstore.ChatModeIsolated, Name: name, NameSource: cursorstore.NameSourceAuto,
		TitleIsPlaceholder: !established, CreatedAt: time.Now().UnixMilli(),
	}
	runtimeChat := draft
	runtimeChat.SessionFile = ""
	record, err := s.ensureChatRuntime(r.Context(), runtimeChat)
	if err != nil {
		s.writeAdoptionTransitionError(w, err)
		return
	}
	result, err := s.copyLegacySession(r.Context(), principal.UserID, source, record.Profile.DurableSessionDir)
	if err != nil {
		s.writeAdoptionError(w, err)
		return
	}
	chat := cursorstore.Chat{
		ID: id, WorkspaceID: ws.ID, CreatedBy: principal.UserID, CWD: record.CWD(),
		Mode: cursorstore.ChatModeIsolated, SessionFile: result.Path, DurableSessionID: result.SessionID,
		SessionProvenance: cursorstore.SessionProvenanceAdopted, Name: name, NameSource: cursorstore.NameSourceAuto,
		TitleIsPlaceholder: !established, CreatedAt: draft.CreatedAt,
	}
	if err := saveAdoptedChat(s.cursors, chat); err != nil {
		s.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, projectChat(chat))
}

func (s *Server) adoptExistingChat(r *http.Request, chat cursorstore.Chat, source diskSession, ownedDirs ...string) (cursorstore.Chat, error) {
	s.chatLifecycleMu.Lock()
	current, err := s.cursors.GetChat(chat.ID)
	if err != nil || current.WorkspaceID != chat.WorkspaceID || s.chatDeleting[chat.ID] {
		s.chatLifecycleMu.Unlock()
		return cursorstore.Chat{}, cursorstore.ErrNotFound
	}
	// Once provenance binds this chat to the deterministic owned destination,
	// later web turns are expected to change its hash. That is idempotent
	// re-adoption, not an untracked destination collision.
	if current.DurableSessionID == source.ID && current.Mode == cursorstore.ChatModeIsolated &&
		(cursorstore.IsRuntimePrivateSession(current) || cursorstore.IsOwnedSession(current, append([]string{s.cursors.OwnedSessionDir()}, ownedDirs...)...)) {
		info, statErr := os.Lstat(current.SessionFile)
		if statErr == nil && info.Mode().IsRegular() {
			s.chatLifecycleMu.Unlock()
			return current, nil
		}
	}
	s.bumpChatLifecycleVersion(chat.ID)
	s.chatLifecycleMu.Unlock()
	afterAdoptionInvalidated(chat.ID)

	runtimeChat := current
	runtimeChat.Mode = cursorstore.ChatModeIsolated
	runtimeChat.SessionFile = ""
	record, err := s.ensureChatRuntime(r.Context(), runtimeChat)
	if err != nil {
		return cursorstore.Chat{}, err
	}
	install := func() error {
		result, copyErr := s.copyLegacySession(r.Context(), current.AccessOwner(s.singleUser()), source, record.Profile.DurableSessionDir)
		if copyErr != nil {
			return copyErr
		}
		return s.cursors.UpdateOwnedIdentity(chat.ID, result.Path, result.SessionID, record.Profile.DurableSessionDir)
	}
	if s.manager != nil {
		err = s.manager.StopAndMutateContext(r.Context(), chat.ID, install)
	} else {
		err = install()
	}
	if err != nil {
		return cursorstore.Chat{}, err
	}
	return s.cursors.GetChat(chat.ID)
}

func (s *Server) writeAdoptionTransitionError(w http.ResponseWriter, err error) {
	var adoptionErr *adoptcopy.Error
	if errors.As(err, &adoptionErr) {
		s.writeAdoptionError(w, err)
		return
	}
	if admission := unsupportedWorkspaceRuntime(err); admission != nil {
		writeChatAdmissionError(w, admission)
		return
	}
	s.writeStoreError(w, err)
}

func (s *Server) copyLegacySession(ctx context.Context, owner string, source diskSession, destinationDir string) (adoptcopy.Result, error) {
	if !s.cfg.MultiUser {
		return adoptcopy.Adopt(ctx, source.Path, destinationDir, source.ID)
	}
	if _, err := adoptcopy.Validate(ctx, source.Path, source.ID); err != nil {
		return adoptcopy.Result{}, err
	}
	account, ok := s.identities.Account(owner)
	if !ok || !account.Provisioned || account.Locked || s.supervisor == nil {
		return adoptcopy.Result{}, errors.New("legacy session owner account is unavailable")
	}
	agentDir, err := s.agentDirForUser(owner)
	if err != nil {
		return adoptcopy.Result{}, err
	}
	home := filepath.Dir(filepath.Dir(agentDir))
	destination := filepath.Join(destinationDir, adoptcopy.DestinationName(source.ID))
	relative, err := filepath.Rel(home, destination)
	if err != nil || filepath.IsAbs(relative) || relative == ".." || strings.HasPrefix(relative, ".."+string(filepath.Separator)) {
		return adoptcopy.Result{}, errors.New("private session destination is outside the owner home")
	}
	if err := s.supervisor.CopyFileAs(ctx, privproto.CopyFileAsArgs{
		Username: account.Username, Src: source.Path, Dst: relative, Mode: 0o600,
	}); err != nil {
		return adoptcopy.Result{}, err
	}
	if _, err := adoptcopy.Validate(ctx, destination, source.ID); err != nil {
		return adoptcopy.Result{}, err
	}
	return adoptcopy.Result{SessionID: source.ID, Path: destination}, nil
}

// handleOpenWorkspaceSession binds a catalog-discovered session directly to
// its original file. Validation is read-only; the provider is opened later by
// the normal chat.create bridge flow.
func (s *Server) handleOpenWorkspaceSession(w http.ResponseWriter, r *http.Request) {
	ws := projectFrom(r.Context()).workspace
	principal, _ := auth.PrincipalFrom(r.Context())
	agentDir, err := s.agentDirForUser(principal.UserID)
	if err != nil {
		s.logger.Error("resolving session open agent directory failed", "user_id", principal.UserID, "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
		return
	}
	var req openWorkspaceSessionRequest
	if decodeJSON(r, &req) != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.Mode != cursorstore.ChatModeShared {
		writeChatAdmissionError(w, &wsbridge.ChatAdmissionError{Code: "runtime_mode_required", Message: "Choose Continue in shared workspace to keep using this original session in place."})
		return
	}
	if admissionErr := s.sharedAdmissionError(principal.UserID, ws.ID); admissionErr != nil {
		writeChatAdmissionError(w, admissionErr)
		return
	}
	// Auto-enrolled identities can be live before their first disk persist.
	// Return the ordinary chat; WS acquisition attaches its existing route.
	for _, chat := range s.cursors.ListChats(ws.ID) {
		if chat.AutoEnrolled && (strings.TrimSpace(req.ID) == chat.ID || strings.TrimSpace(req.ID) == chat.DurableSessionID ||
			strings.TrimSpace(req.ResumeIdentity) != "" && strings.TrimSpace(req.ResumeIdentity) == chat.SessionFile) {
			if chat.Mode != cursorstore.ChatModeShared {
				writeChatAdmissionError(w, &wsbridge.ChatAdmissionError{Code: "session_active", Message: "An externally active session cannot be reclassified for shared execution."})
				return
			}
			writeJSON(w, http.StatusOK, projectChat(chat))
			return
		}
	}
	source, ok, err := findDiskSession(agentDir, ws.Path, strings.TrimSpace(req.ID), strings.TrimSpace(req.ResumeIdentity))
	if err != nil {
		s.logger.Error("reading session open catalog failed", "workspace_id", ws.ID, "err", err)
		writeError(w, http.StatusInternalServerError, "internal server error")
		return
	}
	if !ok {
		writeError(w, http.StatusBadRequest, "session does not belong to workspace catalog")
		return
	}

	// A chat already bound to this exact in-place source is a reopen, not an
	// adoption. Resolve it before the activity gate: another client or the
	// provider itself legitimately writing to the file must not dead-end a
	// second device opening the same session. The provider open later still
	// runs through CursorForOpen, which re-checks activity under the per-chat
	// flight unless this call authorized a force.
	s.adoptionMu.Lock()
	defer s.adoptionMu.Unlock()
	var existing *cursorstore.Chat
	for _, candidate := range s.cursors.ListChats(ws.ID) {
		candidate := candidate
		if sessionMatchesChat(source, candidate) && s.chatRole(principal.UserID, candidate) == identity.RoleNone {
			s.writeStoreError(w, cursorstore.ErrNotFound)
			return
		}
		if cursorstore.IsInPlaceSession(candidate) && candidate.SessionFile == source.Path && candidate.DurableSessionID == source.ID {
			if candidate.Mode != cursorstore.ChatModeShared {
				activity, activityErr := s.activityCheck(r.Context(), source.Path, takeoverActivityWindow)
				if activityErr != nil {
					s.writeAdoptionError(w, activityErr)
					return
				}
				if activity.Changed || activity.SizeDelta != 0 || activity.MtimeDeltaNano != 0 {
					writeJSON(w, http.StatusConflict, sessionActiveResponse{State: "session-active", SizeDelta: activity.SizeDelta, MtimeDeltaNano: activity.MtimeDeltaNano})
					return
				}
				if err := s.seedSharedLegacyConversation(agentDir, candidate.ID, principal.UserID, source); err != nil {
					writeChatAdmissionError(w, &wsbridge.ChatAdmissionError{Code: "shared_legacy_seed_failed", Message: "This conversation cannot be safely continued in shared mode."})
					return
				}
				if err := s.cursors.UpdateMode(candidate.ID, cursorstore.ChatModeShared); err != nil {
					s.writeStoreError(w, err)
					return
				}
				candidate, _ = s.cursors.GetChat(candidate.ID)
			}
			s.authorizeInPlaceOpen(candidate.ID, req.Force)
			writeJSON(w, http.StatusOK, projectChat(candidate))
			return
		}
		if existing == nil && sessionMatchesChat(source, candidate) {
			existing = &candidate
		}
	}

	if !req.Force {
		activity, activityErr := s.activityCheck(r.Context(), source.Path, takeoverActivityWindow)
		if activityErr != nil {
			s.writeAdoptionError(w, activityErr)
			return
		}
		if activity.Changed || activity.SizeDelta != 0 || activity.MtimeDeltaNano != 0 {
			writeJSON(w, http.StatusConflict, sessionActiveResponse{State: "session-active", SizeDelta: activity.SizeDelta, MtimeDeltaNano: activity.MtimeDeltaNano})
			return
		}
	}
	if _, err := adoptcopy.Validate(r.Context(), source.Path, source.ID); err != nil {
		s.writeAdoptionError(w, err)
		return
	}

	if existing != nil {
		if existing.Mode != cursorstore.ChatModeShared {
			if err := s.seedSharedLegacyConversation(agentDir, existing.ID, principal.UserID, source); err != nil {
				writeChatAdmissionError(w, &wsbridge.ChatAdmissionError{Code: "shared_legacy_seed_failed", Message: "This conversation cannot be safely continued in shared mode."})
				return
			}
		}
		chat, transitionErr := s.openExistingChat(r.Context(), *existing, source, req.Force)
		if transitionErr != nil {
			s.writeStoreError(w, transitionErr)
			return
		}
		if chat.Mode != cursorstore.ChatModeShared {
			if err := s.cursors.UpdateMode(chat.ID, cursorstore.ChatModeShared); err != nil {
				s.writeStoreError(w, err)
				return
			}
			chat, _ = s.cursors.GetChat(chat.ID)
		}
		writeJSON(w, http.StatusOK, projectChat(chat))
		return
	}

	name := strings.TrimSpace(req.Name)
	fileName, established := source.Name, source.NameEstablished
	if established || name == "" {
		name = fileName
	}
	if name == "" {
		name = s.defaultChatName(ws)
	}
	placeholder := !established
	id, err := newID("chat-")
	if err != nil {
		s.writeStoreError(w, err)
		return
	}
	chat := cursorstore.Chat{ID: id, WorkspaceID: ws.ID, CreatedBy: principal.UserID, Mode: cursorstore.ChatModeShared, CWD: ws.Path, SessionFile: source.Path, DurableSessionID: source.ID, SessionProvenance: cursorstore.SessionProvenanceInPlace, Name: name, NameSource: cursorstore.NameSourceAuto, TitleIsPlaceholder: placeholder, CreatedAt: time.Now().UnixMilli()}
	if err := s.seedSharedLegacyConversation(agentDir, chat.ID, principal.UserID, source); err != nil {
		writeChatAdmissionError(w, &wsbridge.ChatAdmissionError{Code: "shared_legacy_seed_failed", Message: "This conversation cannot be safely continued in shared mode."})
		return
	}
	s.authorizeInPlaceOpen(chat.ID, req.Force)
	if err := s.cursors.SaveChat(chat); err != nil {
		s.writeStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, projectChat(chat))
}

func (s *Server) authorizeInPlaceOpen(chatID string, force bool) {
	wsbridge.AuthorizeInPlaceOpen(s.cursors, chatID, force, func(ctx context.Context, path string, window time.Duration) (wsbridge.SessionActivity, error) {
		activity, err := s.activityCheck(ctx, path, window)
		return wsbridge.SessionActivity{SizeDelta: activity.SizeDelta, MtimeDeltaNano: activity.MtimeDeltaNano, Changed: activity.Changed}, err
	})
}

func (s *Server) openExistingChat(ctx context.Context, chat cursorstore.Chat, source diskSession, force bool) (cursorstore.Chat, error) {
	s.chatLifecycleMu.Lock()
	current, err := s.cursors.GetChat(chat.ID)
	if err != nil || current.WorkspaceID != chat.WorkspaceID || s.chatDeleting[chat.ID] {
		s.chatLifecycleMu.Unlock()
		return cursorstore.Chat{}, cursorstore.ErrNotFound
	}
	s.bumpChatLifecycleVersion(chat.ID)
	s.chatLifecycleMu.Unlock()
	install := func() error {
		if cursorstore.IsNativeSession(current) {
			return s.cursors.UpdateIdentity(current.ID, source.Path, source.ID)
		}
		s.authorizeInPlaceOpen(current.ID, force)
		return s.cursors.UpdateInPlaceIdentity(current.ID, source.Path, source.ID)
	}
	if s.manager != nil {
		err = s.manager.StopAndMutateContext(ctx, chat.ID, install)
	} else {
		err = install()
	}
	if err != nil {
		return cursorstore.Chat{}, err
	}
	return s.cursors.GetChat(chat.ID)
}

func observeSessionActivity(ctx context.Context, path string, window time.Duration) (sessionActivity, error) {
	before, err := os.Lstat(path)
	if err != nil {
		return sessionActivity{}, &adoptcopy.Error{Kind: adoptcopy.KindIO, Op: "stat activity source", Path: path, Err: errors.Join(adoptcopy.ErrIO, err)}
	}
	timer := time.NewTimer(window)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return sessionActivity{}, ctx.Err()
	case <-timer.C:
	}
	after, err := os.Lstat(path)
	if err != nil {
		return sessionActivity{}, &adoptcopy.Error{Kind: adoptcopy.KindIO, Op: "restat activity source", Path: path, Err: errors.Join(adoptcopy.ErrIO, err)}
	}
	return sessionActivity{SizeDelta: after.Size() - before.Size(), MtimeDeltaNano: after.ModTime().Sub(before.ModTime()).Nanoseconds(), Changed: !os.SameFile(before, after)}, nil
}

func findDiskSession(agentDir, cwd, id, path string) (diskSession, bool, error) {
	if id == "" && path == "" {
		return diskSession{}, false, nil
	}
	sessions, err := listDiskSessions(agentDir, cwd)
	if err != nil {
		return diskSession{}, false, err
	}
	for _, session := range sessions {
		if id != "" && id != session.ID {
			continue
		}
		if path != "" && path != session.Path && path != session.ID {
			continue
		}
		return session, true, nil
	}
	return diskSession{}, false, nil
}

func (s *Server) writeAdoptionError(w http.ResponseWriter, err error) {
	var adoptionErr *adoptcopy.Error
	if !errors.As(err, &adoptionErr) {
		s.logger.Error("session adoption failed", "err", err)
		writeError(w, http.StatusInternalServerError, "session adoption failed")
		return
	}
	status := http.StatusInternalServerError
	switch adoptionErr.Kind {
	case adoptcopy.KindInvalidSource:
		status = http.StatusUnprocessableEntity
	case adoptcopy.KindTooLarge:
		status = http.StatusRequestEntityTooLarge
	case adoptcopy.KindHashMismatch, adoptcopy.KindCollision:
		status = http.StatusConflict
	case adoptcopy.KindIO:
		s.logger.Error("session adoption failed", "kind", adoptionErr.Kind, "err", err)
	}
	writeJSON(w, status, adoptionErrorResponse{Error: "session adoption failed", Code: adoptionErr.Kind})
}
