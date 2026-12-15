package accounts

import (
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"path"
	"slices"
	"sync"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// homeTree answers home file operations from a fixed directory table and
// records every path the supervisor was asked to touch.
type homeTree struct {
	privhelper.Client
	mu      sync.Mutex
	dirs    map[string][]privproto.DirEntry
	usage   privproto.HomeUsageResult
	touched []string
}

func (h *homeTree) touch(path string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.touched = append(h.touched, path)
}

func (h *homeTree) ListDirAs(_ context.Context, args privproto.ListDirAsArgs) (privproto.ListDirResult, error) {
	h.touch(args.Path)
	if h.dirs == nil { // provisioning runs before the fixture sets the table
		return privproto.ListDirResult{}, nil
	}
	entries, ok := h.dirs[args.Path]
	if !ok {
		return privproto.ListDirResult{}, privhelper.ErrFailed
	}
	return privproto.ListDirResult{Entries: entries}, nil
}

func (h *homeTree) ReadFileAs(_ context.Context, args privproto.ReadFileAsArgs) (privproto.ReadFileResult, error) {
	h.touch(args.Path)
	return privproto.ReadFileResult{ContentBase64: "aGk="}, nil
}

func (h *homeTree) RemoveAs(_ context.Context, args privproto.RemoveAsArgs) error {
	h.touch(args.Path)
	return nil
}

func (h *homeTree) HomeUsageAs(_ context.Context, args privproto.HomeUsageAsArgs) (privproto.HomeUsageResult, error) {
	h.touch(args.Path)
	return h.usage, nil
}

func newHomeFilesFixture(t *testing.T) (*Manager, *homeTree, string) {
	t.Helper()
	store := openIdentityStore(t)
	putUser(t, store, "u-home")
	fake := privhelper.NewFake()
	if err := fake.SetResult(privproto.OpProbeACL, privproto.ProbeACLResult{Supported: true}); err != nil {
		t.Fatal(err)
	}
	tree := &homeTree{Client: fake}
	cfg := accountConfig(20_000, 20_010)
	cfg.StateDir = t.TempDir()
	manager, err := New(store, tree, cfg, slog.Default())
	if err != nil {
		t.Fatal(err)
	}
	account, err := manager.Provision(context.Background(), "u-home")
	if err != nil {
		t.Fatal(err)
	}
	home := account.Home
	tree.dirs = map[string][]privproto.DirEntry{
		path.Dir(home): {{Name: path.Base(home), Type: "dir"}},
		home: {
			{Name: ".ssh", Type: "dir"}, {Name: ".omo", Type: "dir"},
			{Name: "notes.txt", Type: "file", Size: 2}, {Name: "big.bin", Type: "file", Size: 3 << 20},
			{Name: "escape", Type: "symlink"},
		},
		path.Join(home, ".omo"):       {{Name: "agent", Type: "dir"}},
		path.Join(home, ".omo/agent"): {{Name: "auth.json", Type: "file"}, {Name: "settings.json", Type: "file"}},
	}
	tree.touched = nil
	return manager, tree, home
}

func TestHomeFiles_RejectPathsOutsideTheHomeBeforeTheSupervisor(t *testing.T) {
	manager, tree, home := newHomeFilesFixture(t)
	for _, outside := range []string{"..", "../omo-u-other", path.Join(path.Dir(home), "omo-u-other", "x"), "/etc/passwd", "a/../../.."} {
		req := HomeRequest{UserID: "u-home", Path: outside}
		if _, err := manager.ListHome(context.Background(), req); !errors.Is(err, ErrHomePathOutside) {
			t.Errorf("list %q = %v, want ErrHomePathOutside", outside, err)
		}
		if _, err := manager.ReadHomeFile(context.Background(), req, 1<<20); !errors.Is(err, ErrHomePathOutside) {
			t.Errorf("read %q = %v, want ErrHomePathOutside", outside, err)
		}
		if err := manager.RemoveHomeEntry(context.Background(), req); !errors.Is(err, ErrHomePathOutside) {
			t.Errorf("remove %q = %v, want ErrHomePathOutside", outside, err)
		}
	}
	if len(tree.touched) != 0 {
		t.Fatalf("supervisor touched %v for out-of-home paths", tree.touched)
	}
}

func TestHomeFiles_RefuseSymlinksAndReportMissingEntries(t *testing.T) {
	manager, _, home := newHomeFilesFixture(t)
	ctx := context.Background()
	link := HomeRequest{UserID: "u-home", Path: "escape"}
	if _, err := manager.ListHome(ctx, link); !errors.Is(err, ErrHomeRefused) {
		t.Fatalf("list symlink = %v, want ErrHomeRefused", err)
	}
	if _, err := manager.ReadHomeFile(ctx, link, 1<<20); !errors.Is(err, ErrHomeRefused) {
		t.Fatalf("read symlink = %v, want ErrHomeRefused", err)
	}
	if err := manager.RemoveHomeEntry(ctx, link); err != nil {
		t.Fatalf("removing the symlink itself = %v", err)
	}
	for _, missing := range []string{"absent.txt", "no/such/dir/file"} {
		if _, err := manager.ReadHomeFile(ctx, HomeRequest{UserID: "u-home", Path: missing}, 1<<20); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("read %q = %v, want fs.ErrNotExist", missing, err)
		}
	}
	if _, err := manager.ReadHomeFile(ctx, HomeRequest{UserID: "u-home", Path: path.Join(home, "big.bin")}, 1<<20); !errors.Is(err, ErrHomeFileTooLarge) {
		t.Fatalf("read big file = %v, want ErrHomeFileTooLarge", err)
	}
	if err := manager.RemoveHomeEntry(ctx, HomeRequest{UserID: "u-home", Path: home}); !errors.Is(err, ErrHomeRoot) {
		t.Fatalf("remove home = %v, want ErrHomeRoot", err)
	}
	if _, err := manager.ListHome(ctx, HomeRequest{UserID: "local"}); !errors.Is(err, ErrLocalUser) {
		t.Fatalf("local admin list = %v, want ErrLocalUser", err)
	}
}

func TestHomeFiles_HideSensitiveEntriesUntilRevealed(t *testing.T) {
	manager, tree, home := newHomeFilesFixture(t)
	ctx := context.Background()
	names := func(listing HomeListing) []string {
		var result []string
		for _, entry := range listing.Entries {
			result = append(result, entry.Name)
		}
		return result
	}
	for _, test := range []struct {
		path, hidden string
	}{{path: "", hidden: ".ssh"}, {path: ".omo/agent", hidden: "auth.json"}} {
		hiddenListing, err := manager.ListHome(ctx, HomeRequest{UserID: "u-home", Path: test.path})
		if err != nil {
			t.Fatal(err)
		}
		revealed, err := manager.ListHome(ctx, HomeRequest{UserID: "u-home", Path: test.path, Reveal: true})
		if err != nil {
			t.Fatal(err)
		}
		if slices.Contains(names(hiddenListing), test.hidden) || !slices.Contains(names(revealed), test.hidden) {
			t.Fatalf("%q: hidden %v, revealed %v", test.path, names(hiddenListing), names(revealed))
		}
	}

	tree.usage = privproto.HomeUsageResult{TotalBytes: 300, Files: 3, Largest: []privproto.UsageFile{
		{Path: ".ssh/id_ed25519", Size: 200}, {Path: "notes.txt", Size: 60}, {Path: ".omo/agent/auth.json", Size: 40},
	}}
	usage, err := manager.HomeUsage(ctx, "u-home", false)
	if err != nil {
		t.Fatal(err)
	}
	if usage.TotalBytes != 300 || len(usage.Largest) != 1 || usage.Largest[0].Path != path.Join(home, "notes.txt") {
		t.Fatalf("usage = %+v, want sensitive files hidden and absolute paths", usage)
	}
	if revealed, err := manager.HomeUsage(ctx, "u-home", true); err != nil || len(revealed.Largest) != 3 {
		t.Fatalf("revealed usage = %+v, %v", revealed, err)
	}
}
