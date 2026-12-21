package accounts

import (
	"context"
	"errors"
	"path"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/omoconfig"
)

func TestOmoConfigReadWriteThroughTheUserHome(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	ctx := context.Background()
	jsoncPath := path.Join(account.home, ".omo", "omo.jsonc")

	// Given no ~/.omo, reading reports an absent omo.jsonc and creates nothing.
	for dir := range home.dirs {
		if dir == path.Join(account.home, ".omo") || path.Dir(dir) == path.Join(account.home, ".omo") {
			delete(home.dirs, dir)
		}
	}
	config, err := manager.ReadOmoConfig(ctx, account.userID)
	if err != nil || config.Exists || config.Path != jsoncPath || config.Revision != "" {
		t.Fatalf("initial config = %+v, %v", config, err)
	}
	if _, created := home.dirMode(path.Join(account.home, ".omo")); created {
		t.Fatal("reading created ~/.omo")
	}

	// When the user saves, ~/.omo is private and the file is 0600.
	content := "{\n  // pinned\n  \"categories\": { \"quick\": { \"model\": \"a/b\" } },\n}\n"
	saved, err := manager.WriteOmoConfig(ctx, account.userID, content, "")
	if err != nil || !saved.Exists || saved.Revision == "" {
		t.Fatalf("save = %+v, %v", saved, err)
	}
	if mode, ok := home.dirMode(path.Join(account.home, ".omo")); !ok || mode != 0o700 {
		t.Fatalf("~/.omo mode = %o, %v", mode, ok)
	}
	if got := string(home.file(t, jsoncPath, 0o600)); got != content {
		t.Fatalf("written = %q", got)
	}

	// A stale revision and invalid JSONC are refused without writing.
	if _, err := manager.WriteOmoConfig(ctx, account.userID, "{}", ""); !errors.Is(err, omoconfig.ErrConflict) {
		t.Fatalf("stale save = %v, want ErrConflict", err)
	}
	if _, err := manager.WriteOmoConfig(ctx, account.userID, "{", saved.Revision); !errors.Is(err, omoconfig.ErrInvalid) {
		t.Fatalf("invalid save = %v, want ErrInvalid", err)
	}
	reread, err := manager.ReadOmoConfig(ctx, account.userID)
	if err != nil || reread.Content != content || reread.Revision != saved.Revision {
		t.Fatalf("reread = %+v, %v", reread, err)
	}
}

func TestOmoConfigKeepsALegacyOmoJSON(t *testing.T) {
	manager, home, account := newSSHKeyFixture(t)
	ctx := context.Background()
	legacy := path.Join(account.home, ".omo", "omo.json")
	home.dirs[path.Join(account.home, ".omo")] = 0o700
	initial := `{"categories":{"quick":{"model":"a/b"}}}`
	home.files[legacy] = memoryFile{content: []byte(initial), mode: 0o600}

	config, err := manager.ReadOmoConfig(ctx, account.userID)
	if err != nil || config.Path != legacy || config.Content != initial {
		t.Fatalf("legacy config = %+v, %v", config, err)
	}
	if _, err := manager.WriteOmoConfig(ctx, account.userID, `{"task":{"default_concurrency":2}}`, config.Revision); err != nil {
		t.Fatal(err)
	}
	if home.exists(path.Join(account.home, ".omo", "omo.jsonc")) {
		t.Fatal("save created omo.jsonc beside omo.json")
	}
}

func TestOmoConfigRefusesTheLocalAdmin(t *testing.T) {
	manager, _, _ := newSSHKeyFixture(t)
	if _, err := manager.ReadOmoConfig(context.Background(), "local"); !errors.Is(err, ErrLocalUser) {
		t.Fatalf("local read = %v, want ErrLocalUser", err)
	}
}
