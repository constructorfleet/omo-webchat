package cursorstore

import (
	"path/filepath"
	"testing"
)

func TestIssue26TurnDisplaySettingsPersistForEachScope(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	store := mustOpen(t, path)
	if err := store.SaveWorkspace(testWorkspace("ws")); err != nil {
		t.Fatal(err)
	}
	chat := testChat("chat", "ws")
	if err := store.SaveChat(chat); err != nil {
		t.Fatal(err)
	}

	expanded := TurnDisplayExpanded
	minimal := TurnDisplayMinimal
	if err := store.PatchUserTurnDisplay("user-a", TurnDisplayPatch{
		TurnBlockThinking: &expanded,
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.PatchProjectTurnDisplay("ws", TurnDisplayPatch{
		TurnBlockTools: &minimal,
	}); err != nil {
		t.Fatal(err)
	}
	if err := store.PatchChatTurnDisplay("chat", TurnDisplayPatch{
		TurnBlockThinking: &minimal,
	}); err != nil {
		t.Fatal(err)
	}

	reopened := mustOpen(t, path)
	if got, want := reopened.UserTurnDisplay("user-a"), (TurnDisplaySettings{Thinking: TurnDisplayExpanded}); got != want {
		t.Fatalf("user settings = %+v, want %+v", got, want)
	}
	if got, want := reopened.ProjectTurnDisplay("ws"), (TurnDisplaySettings{Tools: TurnDisplayMinimal}); got != want {
		t.Fatalf("project settings = %+v, want %+v", got, want)
	}
	gotChat, err := reopened.GetChat("chat")
	if err != nil {
		t.Fatal(err)
	}
	if got, want := gotChat.TurnDisplay, (TurnDisplaySettings{Thinking: TurnDisplayMinimal}); got != want {
		t.Fatalf("conversation settings = %+v, want %+v", got, want)
	}

	if err := reopened.PatchChatTurnDisplay("chat", TurnDisplayPatch{
		TurnBlockThinking: nil,
	}); err != nil {
		t.Fatal(err)
	}
	gotChat, err = mustOpen(t, path).GetChat("chat")
	if err != nil {
		t.Fatal(err)
	}
	if gotChat.TurnDisplay != (TurnDisplaySettings{}) {
		t.Fatalf("cleared conversation settings = %+v, want inherit", gotChat.TurnDisplay)
	}
}
