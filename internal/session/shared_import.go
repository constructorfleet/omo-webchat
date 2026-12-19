package session

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"path/filepath"
	"slices"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func sharedNativeIdentity(chatID string, actor SharedActor, sessionDir string) (string, string) {
	digest := sha256.Sum256([]byte(strings.Join([]string{chatID, actor.ID, actor.Generation}, "\x00")))
	identity := append([]byte(nil), digest[:16]...)
	identity[6] = identity[6]&0x0f | 0x50
	identity[8] = identity[8]&0x3f | 0x80
	raw := hex.EncodeToString(identity)
	id := raw[:8] + "-" + raw[8:12] + "-" + raw[12:16] + "-" + raw[16:20] + "-" + raw[20:]
	return id, filepath.Join(sessionDir, "shared-"+id+".jsonl")
}

func (m *Manager) importSharedCheckpoints(ctx context.Context, chat ChatRef, engine Engine, cursor Cursor) (Cursor, bool, error) {
	sharedChat, ok := chat.(SharedChatActorRef)
	if !ok {
		return cursor, false, nil
	}
	ledger, ok := m.cfg.Store.(SharedCheckpointCursorStore)
	if !ok {
		return cursor, false, &workspaceruntime.CapabilityError{Code: "shared_checkpoint_required"}
	}
	actor := sharedChat.SharedActor()
	if actor.quarantined() {
		return cursor, false, fmt.Errorf("session: shared chat reference has no actor authority: %w", ErrSharedQuarantined)
	}
	revisions, err := ledger.PendingSharedCheckpoints(chat.ChatID(), actor)
	if err != nil || len(revisions) == 0 {
		return cursor, false, err
	}
	if engine.Client == nil || m.cfg.RuntimeFor == nil {
		return cursor, false, &workspaceruntime.CapabilityError{Code: "shared_checkpoint_required"}
	}
	info := engine.Client.ProtocolInfo()
	if info == nil || !slices.Contains(info.Capabilities, "shared_checkpoint_v1") {
		return cursor, false, &workspaceruntime.CapabilityError{Code: "shared_checkpoint_required"}
	}
	profile, err := m.cfg.RuntimeFor(ctx, chat.ChatID())
	if err != nil {
		return cursor, false, fmt.Errorf("session: resolve shared checkpoint profile: %w", err)
	}
	if profile == nil || profile.Mode != "shared" || profile.DurableSessionDir == "" {
		return cursor, false, workspaceruntime.ErrInvalid
	}

	created := false
	for _, revision := range revisions {
		sessionID, sessionFile := cursor.DurableSessionID, cursor.SessionFile
		create := sessionFile == ""
		if create {
			sessionID, sessionFile = sharedNativeIdentity(chat.ChatID(), actor, profile.DurableSessionDir)
		} else if filepath.Dir(sessionFile) != profile.DurableSessionDir {
			return cursor, created, workspaceruntime.ErrInvalid
		}
		messages := make([]omorpc.SharedCheckpointMessage, len(revision.Messages))
		for i, message := range revision.Messages {
			media := make([]omorpc.SharedCheckpointMedia, len(message.Media))
			for j, item := range message.Media {
				media[j] = omorpc.SharedCheckpointMedia{Data: item.Data, MimeType: item.MimeType}
			}
			messages[i] = omorpc.SharedCheckpointMessage{
				Actor: message.Actor, Role: message.Role, Text: message.Text, Media: media,
			}
		}
		data, err := engine.Client.ImportSharedCheckpoint(ctx, profile, sessionFile, sessionID, create, omorpc.SharedCheckpoint{
			ChatID: chat.ChatID(), Revision: revision.Revision, Messages: messages,
		})
		if err != nil {
			return cursor, created, fmt.Errorf("session: import shared revision %d: %w", revision.Revision, err)
		}
		if data.DurableSessionID != sessionID || data.SessionFile != sessionFile ||
			data.Revision != revision.Revision || data.EntryID == "" || data.Hash == "" {
			return cursor, created, fmt.Errorf("%w: engine returned a mismatched shared checkpoint mapping", ErrSharedCheckpointConflict)
		}
		if create {
			if err := m.cfg.Store.UpdateIdentity(ctx, chat.ChatID(), data.SessionFile, data.DurableSessionID); err != nil {
				return cursor, created, fmt.Errorf("session: persist shared native identity: %w", err)
			}
			cursor.SessionFile, cursor.DurableSessionID = data.SessionFile, data.DurableSessionID
			created = true
		}
		if err := ledger.MarkSharedCheckpointApplied(chat.ChatID(), actor, revision); err != nil {
			return cursor, created, fmt.Errorf("session: record imported shared revision %d: %w", revision.Revision, err)
		}
	}
	return cursor, created, nil
}
