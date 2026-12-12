package accounts

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestReadOmoConfigOffersDefaultTemplateWhenAbsent(t *testing.T) {
	store := openIdentityStore(t)
	putUser(t, store, "u-default")
	fake := privhelper.NewFake()
	if err := fake.SetResult(privproto.OpProbeACL, privproto.ProbeACLResult{Supported: true}); err != nil {
		t.Fatal(err)
	}
	home := &memoryHome{Client: fake, files: map[string]memoryFile{}, dirs: map[string]uint32{}}
	cfg := accountConfig(20_000, 20_010)
	cfg.StateDir = t.TempDir()
	manager, err := New(store, home, cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	account, err := manager.Provision(context.Background(), "u-default")
	if err != nil {
		t.Fatal(err)
	}
	home.dirs[account.Home] = 0o700
	home.dirs[filepath.Join(account.Home, ".omo")] = 0o700

	template := "{\n  // default template\n  \"model_profile\": \"default\"\n}\n"
	manager.SetDefaultOmoConfigResolver(func() (string, bool) { return template, true })

	got, err := manager.ReadOmoConfig(context.Background(), "u-default")
	if err != nil {
		t.Fatal(err)
	}
	if got.Exists || got.Content != template || got.Revision != "" {
		t.Fatalf("ReadOmoConfig = %+v, want absent config with default draft", got)
	}

	saved, err := manager.WriteOmoConfig(context.Background(), "u-default", got.Content+"\n", got.Revision)
	if err != nil || !saved.Exists {
		t.Fatalf("WriteOmoConfig = %+v, %v", saved, err)
	}
	manager.SetDefaultOmoConfigResolver(func() (string, bool) { return "changed", true })
	got, err = manager.ReadOmoConfig(context.Background(), "u-default")
	if err != nil || got.Content == "changed" {
		t.Fatalf("user config overwritten by template: %+v, %v", got, err)
	}
}

func TestProvisionSeedsDefaultOmoConfigOnce(t *testing.T) {
	store := openIdentityStore(t)
	putUser(t, store, "u-seed")
	fake := privhelper.NewFake()
	if err := fake.SetResult(privproto.OpProbeACL, privproto.ProbeACLResult{Supported: true}); err != nil {
		t.Fatal(err)
	}
	home := &memoryHome{Client: fake, files: map[string]memoryFile{}, dirs: map[string]uint32{}}
	cfg := accountConfig(20_000, 20_010)
	cfg.StateDir = t.TempDir()
	manager, err := New(store, home, cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}

	template := "{\n  // seeded\n  \"model_profile\": \"default\"\n}\n"
	manager.SetDefaultOmoConfigResolver(func() (string, bool) { return template, true })
	account, err := manager.Provision(context.Background(), "u-seed")
	if err != nil {
		t.Fatal(err)
	}
	target := filepath.Join(account.Home, ".omo", "omo.jsonc")
	file, ok := home.files[target]
	if !ok || string(file.content) != template || file.mode != 0o600 {
		t.Fatalf("seeded file = %+v, exists=%v, want 0600 template", file, ok)
	}

	userEdited := "{\n  \"model_profile\": \"custom\"\n}\n"
	home.files[target] = memoryFile{content: []byte(userEdited), mode: 0o600}
	if _, err := manager.Provision(context.Background(), "u-seed"); err != nil {
		t.Fatal(err)
	}
	if got := home.files[target].content; string(got) != userEdited {
		t.Fatalf("second Provision overwrote user config: %s", got)
	}
}
