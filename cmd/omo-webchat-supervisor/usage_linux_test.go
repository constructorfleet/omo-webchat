//go:build linux

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func Test_homeUsageBeneath_totals_the_tree_without_following_symlinks(t *testing.T) {
	base := t.TempDir()
	home, outside := filepath.Join(base, "home"), filepath.Join(base, "outside")
	for _, dir := range []string{filepath.Join(home, "a", "b"), outside} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for name, size := range map[string]int{
		filepath.Join(home, "small.txt"):         10,
		filepath.Join(home, "a", "mid.bin"):      100,
		filepath.Join(home, "a", "b", "big.bin"): 1000,
		filepath.Join(outside, "huge.bin"):       100000,
	} {
		if err := os.WriteFile(name, []byte(strings.Repeat("x", size)), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(outside, filepath.Join(home, "link")); err != nil {
		t.Fatal(err)
	}

	result, err := homeUsageBeneath(openDirFD(t, home), ".", 2)
	if err != nil {
		t.Fatal(err)
	}
	want := []privproto.UsageFile{{Path: "a/b/big.bin", Size: 1000}, {Path: "a/mid.bin", Size: 100}}
	if result.TotalBytes != 1110 || result.Files != 3 || result.Truncated || len(result.Largest) != 2 ||
		result.Largest[0] != want[0] || result.Largest[1] != want[1] {
		t.Fatalf("usage = %+v, want 1110 bytes in 3 files, largest %v", result, want)
	}
	if _, err := homeUsageBeneath(openDirFD(t, home), "link", 2); err == nil {
		t.Fatal("walk started through a symlinked root")
	}
}
