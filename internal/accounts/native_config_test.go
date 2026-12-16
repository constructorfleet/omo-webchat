package accounts

import (
	"context"
	"errors"
	"path"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestNativeConfigWritesAsOwningAccountWithPrivateMode(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	content := `{"mcpServers":{"local":{"command":"safe"}}}`
	got, err := manager.WriteNativeConfig(context.Background(), NativeConfigWrite{UserID: account.userID, Kind: "mcp", Content: content})
	if err != nil {
		t.Fatal(err)
	}
	wantPath := path.Join(account.home, ".omo", "agent", "mcp.json")
	if got.Path != wantPath || !got.Exists || got.Content != content {
		t.Fatalf("result = %+v", got)
	}
	if file := home.file(t, wantPath, 0o600); string(file) != content {
		t.Fatalf("file = %s", file)
	}
	owner, ok := manager.identities.Account(account.userID)
	if !ok || len(home.writeUsernames) == 0 || home.writeUsernames[len(home.writeUsernames)-1] != owner.Username {
		t.Fatalf("writes = %v, owner = %q", home.writeUsernames, owner.Username)
	}
}

func TestNativeConfigLSPUsesTheFileOmoReads(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	content := `{"lsp":{"typescript":{"priority":100}}}`
	if _, err := manager.WriteNativeConfig(context.Background(), NativeConfigWrite{UserID: account.userID, Kind: "lsp", Content: content}); err != nil {
		t.Fatal(err)
	}
	wantPath := path.Join(account.home, ".omo", "lsp-client.json")
	if file := home.file(t, wantPath, 0o600); string(file) != content {
		t.Fatalf("file = %s", file)
	}
	got, err := manager.ReadNativeConfig(context.Background(), account.userID, "lsp")
	if err != nil {
		t.Fatal(err)
	}
	if got.Path != wantPath || !got.Exists || got.Content != content {
		t.Fatalf("read = %+v", got)
	}
}

func TestNativeConfigRejectsInvalidDocumentsBeforeWriting(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	initialWrites := len(home.writeUsernames)
	if _, err := manager.WriteNativeConfig(context.Background(), NativeConfigWrite{UserID: account.userID, Kind: "lsp", Content: `{"lsp":{"x":{"command":"bad"}}}`}); err == nil {
		t.Fatal("invalid LSP document accepted")
	}
	if len(home.writeUsernames) != initialWrites {
		t.Fatalf("invalid write reached supervisor: %v", home.writeUsernames[initialWrites:])
	}
}

type symlinkNativeHome struct{ *memoryHome }

func (h symlinkNativeHome) ListDirAs(ctx context.Context, args privproto.ListDirAsArgs) (privproto.ListDirResult, error) {
	result, err := h.memoryHome.ListDirAs(ctx, args)
	if err == nil {
		result.Entries = append(result.Entries, privproto.DirEntry{Name: "mcp.json", Type: "symlink"})
	}
	return result, err
}

func TestNativeConfigRefusesExistingSymlink(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	home.dirs[path.Join(account.home, ".omo", "agent")] = 0o700
	manager.supervisor = symlinkNativeHome{home}
	initialWrites := len(home.writeUsernames)
	if _, err := manager.WriteNativeConfig(context.Background(), NativeConfigWrite{UserID: account.userID, Kind: "mcp", Content: `{"mcpServers":{}}`}); !errors.Is(err, omoconfig.ErrSymlink) {
		t.Fatalf("write symlink = %v", err)
	}
	if len(home.writeUsernames) != initialWrites {
		t.Fatalf("symlink write reached supervisor: %v", home.writeUsernames[initialWrites:])
	}
}
