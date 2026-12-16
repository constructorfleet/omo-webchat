package cursorstore

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestPrivateChat_persists_default_mode_and_creator_when_new(t *testing.T) {
	for _, provenance := range []string{"", SessionProvenanceNative} {
		t.Run(provenance, func(t *testing.T) {
			// Given
			path := filepath.Join(t.TempDir(), "state.json")
			store := mustOpen(t, path)
			if err := store.SaveWorkspace(testWorkspace("ws")); err != nil {
				t.Fatal(err)
			}
			chat := Chat{ID: "private", WorkspaceID: "ws", CreatedBy: "creator", EngineOwner: "local", SessionProvenance: provenance}
			// When
			if err := store.SaveChat(chat); err != nil {
				t.Fatal(err)
			}
			// Then
			got, err := mustOpen(t, path).GetChat(chat.ID)
			if err != nil {
				t.Fatal(err)
			}
			if got.Mode != ChatModeIsolated || got.CreatedBy != "creator" {
				t.Fatalf("reopened chat = %+v", got)
			}
		})
	}
}

func TestPrivateChat_keeps_unclassified_mode_when_loading_legacy(t *testing.T) {
	// Given
	path := filepath.Join(t.TempDir(), "state.json")
	data := []byte(`{"workspaces":[{"id":"ws"}],"chats":{"old":{"id":"old","workspaceId":"ws","createdBy":"creator","engineOwner":"local"}}}`)
	if err := os.WriteFile(path, data, 0o600); err != nil {
		t.Fatal(err)
	}
	// When
	got, err := mustOpen(t, path).GetChat("old")
	// Then
	if err != nil {
		t.Fatal(err)
	}
	if got.Mode != ChatModeUnclassified || got.AccessOwner(false) != "creator" {
		t.Fatalf("legacy chat = %+v", got)
	}
}

func TestPrivateChat_legacy_access_requires_unambiguous_owner(t *testing.T) {
	for _, tc := range []struct {
		name       string
		chat       Chat
		actor      string
		singleUser bool
		visible    bool
	}{
		{"creator wins", Chat{CreatedBy: "creator", EngineOwner: "local"}, "creator", false, true},
		{"routing is not ownership", Chat{CreatedBy: "creator", EngineOwner: "other"}, "other", false, false},
		{"shared engine is ambiguous", Chat{EngineOwner: "local"}, "local", false, false},
		{"missing attribution", Chat{}, "owner", false, false},
		{"explicit legacy takeover", Chat{EngineOwner: "creator"}, "creator", false, true},
		{"actual single user", Chat{}, "local", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// Given: a legacy record without mode.
			// When
			visible := tc.chat.VisibleTo(tc.actor, tc.singleUser)
			// Then
			if visible != tc.visible {
				t.Fatalf("visibility = %v, want %v", visible, tc.visible)
			}
		})
	}
}

func TestSharedChat_persists_explicit_mode_when_reopened(t *testing.T) {
	// Given
	path := filepath.Join(t.TempDir(), "state.json")
	store := mustOpen(t, path)
	if err := store.SaveWorkspace(testWorkspace("ws")); err != nil {
		t.Fatal(err)
	}
	var chat Chat
	if err := json.Unmarshal([]byte(`{"id":"shared","workspaceId":"ws","createdBy":"creator","mode":"shared"}`), &chat); err != nil {
		t.Fatal(err)
	}
	// When
	if err := store.SaveChat(chat); err != nil {
		t.Fatal(err)
	}
	// Then
	got, err := mustOpen(t, path).GetChat(chat.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Mode != ChatModeShared || got.CreatedBy != "creator" {
		t.Fatalf("reopened chat = %+v", got)
	}
}
