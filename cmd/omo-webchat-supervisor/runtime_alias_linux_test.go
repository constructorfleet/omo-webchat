//go:build linux

package main

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

func TestPrivateRuntimeGitInfoAlias(t *testing.T) {
	// Given: A's registered runtime is moved into B's real Git info directory.
	fx, projectA := runtimeFixture(t)
	client := runtimeSocketClient(t, fx)
	result, err := client.ProvisionRuntime(t.Context(), privproto.ProvisionRuntimeArgs{
		RuntimeAccount: runtimeTestAccount(), Path: projectA, ChatID: "chat-1", Generation: "gen-1",
	})
	if err != nil {
		t.Fatal(err)
	}
	private := filepath.Join(projectA, ".omo", "webchat-runtime")
	for _, path := range []string{filepath.Join(private, "exclude"), filepath.Join(result.StateRoot, "canary")} {
		if err := os.WriteFile(path, []byte("private content\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	projectB := filepath.Join(fx.root, "project-b")
	if err := os.Mkdir(projectB, 0o755); err != nil {
		t.Fatal(err)
	}
	runtimeGit(t, projectB, "init", "-q")
	info := filepath.Join(projectB, ".git", "info")
	if err := os.Rename(info, filepath.Join(projectB, ".git", "original-info")); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(private, info); err != nil {
		t.Fatal(err)
	}
	type privateEntry struct {
		content, acl string
		mode         os.FileMode
	}
	snapshot := func() map[string]privateEntry {
		t.Helper()
		entries := make(map[string]privateEntry)
		if err := filepath.WalkDir(info, func(path string, entry fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			relative, err := filepath.Rel(info, path)
			if err != nil {
				return err
			}
			stat, err := entry.Info()
			if err != nil {
				return err
			}
			var content []byte
			if !entry.IsDir() {
				content, err = os.ReadFile(path)
				if err != nil {
					return err
				}
			}
			entries[relative] = privateEntry{content: string(content), acl: getfacl(t, path), mode: stat.Mode()}
			return nil
		}); err != nil {
			t.Fatal(err)
		}
		return entries
	}
	before := snapshot()
	watch, err := unix.InotifyInit1(unix.IN_CLOEXEC | unix.IN_NONBLOCK)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := unix.Close(watch); err != nil {
			t.Error(err)
		}
	}()
	if _, err := unix.InotifyAddWatch(watch, info, unix.IN_CREATE|unix.IN_DELETE|unix.IN_MODIFY|unix.IN_ATTRIB|unix.IN_MOVED_FROM|unix.IN_MOVED_TO|unix.IN_CLOSE_WRITE); err != nil {
		t.Fatal(err)
	}

	// When: the real socket client attempts B's provisioning.
	_, err = client.ProvisionRuntime(t.Context(), privproto.ProvisionRuntimeArgs{Path: projectB})

	// Then: typed refusal occurs without even a transient lock/write, and the
	// entire private tree retains its bytes, entries, modes and effective ACLs.
	if !errors.Is(err, privhelper.ErrRejected) {
		t.Errorf("private Git info alias result = %v, want typed rejection", err)
	}
	// Inotify queues mutations synchronously; the completed RPC is the barrier.
	// One nonblocking read detects a write-then-cleanup too, without polling.
	events := make([]byte, 4096)
	if n, readErr := unix.Read(watch, events); !errors.Is(readErr, unix.EAGAIN) {
		t.Errorf("private Git info mutated before refusal: events=%d error=%v data=%q", n, readErr, events[:max(n, 0)])
	}
	if after := snapshot(); !reflect.DeepEqual(after, before) {
		t.Errorf("private bytes/entries/ACLs changed: before=%+v after=%+v", before, after)
	}
}

func TestRuntimeNamespace_refuses_private_inode_when_used_as_source(t *testing.T) {
	// Given: a managed namespace renamed to an ordinary-looking project path.
	fx, project := runtimeFixture(t)
	fx.ok(t, privproto.OpProvisionRuntime, runtimeRequest(project))
	alias := filepath.Join(fx.root, "alias")
	if err := os.Rename(filepath.Join(project, ".omo", "webchat-runtime"), alias); err != nil {
		t.Fatal(err)
	}
	// When: another provisioning request treats it as public source.
	_, rpcErr := fx.call(t, privproto.OpProvisionRuntime, runtimeRequest(alias))
	// Then: registered private identity refuses the alias.
	mustCode(t, rpcErr, privproto.CodeRejected)
}

func TestRuntimeNamespace_refuses_private_inode_when_used_as_gitdir(t *testing.T) {
	// Given: another project's registered namespace renamed into .git.
	fx, project := runtimeFixture(t)
	fx.ok(t, privproto.OpProvisionRuntime, runtimeRequest(project))
	other := filepath.Join(fx.root, "other")
	if err := os.Mkdir(other, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(project, ".omo", "webchat-runtime"), filepath.Join(other, ".git")); err != nil {
		t.Fatal(err)
	}
	// When: provisioning would otherwise write an exclude file inside it.
	_, rpcErr := fx.call(t, privproto.OpProvisionRuntime, runtimeRequest(other))
	// Then: directory identity, not the user-controlled Git name, denies it.
	mustCode(t, rpcErr, privproto.CodeRejected)
}
