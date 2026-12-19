package api

import (
	"context"
	"errors"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/session"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

var errStaleRuntimeCompletion = errors.New("runtime completion identity changed")

func runtimeCompletionMatches(chat cursorstore.Chat, record workspaceruntime.Record, completion session.RuntimeCompletion, owner string) bool {
	return chat.ID == completion.ChatID && chat.Mode == cursorstore.ChatModeIsolated &&
		chat.DurableSessionID == completion.SessionID && chat.SessionFile == completion.SessionFile &&
		chat.CWD == completion.WorkspaceRuntime.CWD() &&
		filepath.Dir(completion.SessionFile) == completion.WorkspaceRuntime.DurableSessionDir &&
		record.Owner == owner && record.Profile == completion.WorkspaceRuntime
}

func (s *Server) reclaimRuntimeOnTerminal(completion session.RuntimeCompletion, chatVersion uint64) {
	if s.runtimes == nil || s.manager == nil || s.queue == nil ||
		s.queue.HasBacklog(completion.ChatID) || completion.WorkspaceRuntime.Mode != "isolated" {
		return
	}
	guard := s.manager.RuntimeCompletionGuard(completion)
	if guard == nil || !guard() || s.chatLifecycleVersion(completion.ChatID) != chatVersion {
		return
	}
	chat, err := s.cursors.GetChat(completion.ChatID)
	if err != nil {
		return
	}
	owner := chat.AccessOwner(s.singleUser())
	record, err := s.runtimes.Lookup(completion.ChatID)
	if err != nil || !runtimeCompletionMatches(chat, record, completion, owner) {
		return
	}
	s.chatLifecycleMu.Lock()
	if s.chatDeleting[completion.ChatID] || s.chatLifecycleVersion(completion.ChatID) != chatVersion {
		s.chatLifecycleMu.Unlock()
		return
	}
	s.chatDeleting[completion.ChatID] = true
	s.bumpChatLifecycleVersion(completion.ChatID)
	s.chatLifecycleMu.Unlock()
	defer func() {
		s.chatLifecycleMu.Lock()
		delete(s.chatDeleting, completion.ChatID)
		s.chatLifecycleMu.Unlock()
	}()

	ctx, cancel := context.WithTimeout(context.Background(), chatStopTimeout)
	defer cancel()
	err = s.manager.StopAndMutateGuardedContext(ctx, completion.ChatID, func() error {
		if !guard() {
			return errStaleRuntimeCompletion
		}
		return nil
	}, func() error {
		current, err := s.cursors.GetChat(completion.ChatID)
		if err != nil || !runtimeCompletionMatches(current, record, completion, owner) {
			return errStaleRuntimeCompletion
		}
		currentRecord, err := s.runtimes.Lookup(completion.ChatID)
		if err != nil || currentRecord.Profile != record.Profile || currentRecord.Identity != record.Identity {
			return errStaleRuntimeCompletion
		}
		if s.queue.HasBacklog(completion.ChatID) {
			return errStaleRuntimeCompletion
		}
		return s.reclaimCleanRuntime(ctx, owner, currentRecord)
	})
	if err != nil && !errors.Is(err, errStaleRuntimeCompletion) {
		s.logger.Warn("retaining runtime after terminal lifecycle cleanup failure", "chat_id", completion.ChatID, "err", err)
	}
}

func (s *Server) reclaimCleanRuntime(ctx context.Context, owner string, record workspaceruntime.Record) error {
	items, err := s.runtimes.Retained(ctx, owner, func(string) bool { return false })
	if err != nil {
		return err
	}
	for _, item := range items {
		if item.Record.Profile.ChatID != record.Profile.ChatID || item.Record.Profile != record.Profile || !item.Eligible {
			continue
		}
		return s.runtimes.Cleanup(ctx, record.Profile.ChatID, record.OwnerKey, item.Revision)
	}
	return nil
}
