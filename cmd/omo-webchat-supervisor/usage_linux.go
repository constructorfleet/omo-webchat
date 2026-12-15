//go:build linux

package main

import (
	"cmp"
	"slices"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

// The walk is bounded so one request cannot pin the worker on a huge tree;
// hitting either budget marks the answer truncated.
const (
	maxUsageEntries = 1_000_000
	maxUsageDepth   = 64
)

type usageWalker struct {
	limit  int
	budget int
	result privproto.HomeUsageResult
}

// homeUsageBeneath sums the regular files beneath rel and keeps the limit
// largest. Every directory is opened beneath its parent with openat2
// NO_SYMLINKS, so a symlink is never followed out of the home.
func homeUsageBeneath(homeFD int, rel string, limit int) (privproto.HomeUsageResult, error) {
	dirFD, err := openBeneath(homeFD, rel, unix.O_PATH|unix.O_DIRECTORY)
	if err != nil {
		return privproto.HomeUsageResult{}, err
	}
	defer unix.Close(dirFD)
	names, err := readDirNames(dirFD)
	if err != nil {
		return privproto.HomeUsageResult{}, err
	}
	walker := usageWalker{limit: limit, budget: maxUsageEntries}
	walker.walk(dirFD, "", names, 0)
	walker.trim()
	if walker.result.Largest == nil {
		walker.result.Largest = []privproto.UsageFile{}
	}
	return walker.result, nil
}

// walk skips a subdirectory the user cannot read instead of failing the
// whole answer; only the walked root must be listable.
func (w *usageWalker) walk(dirFD int, prefix string, names []string, depth int) {
	for _, name := range names {
		if w.budget == 0 {
			w.result.Truncated = true
			return
		}
		w.budget--
		var stat unix.Stat_t
		if unix.Fstatat(dirFD, name, &stat, unix.AT_SYMLINK_NOFOLLOW) != nil {
			continue
		}
		path := name
		if prefix != "" {
			path = prefix + "/" + name
		}
		switch stat.Mode & unix.S_IFMT {
		case unix.S_IFREG:
			w.result.TotalBytes += stat.Size
			w.result.Files++
			w.result.Largest = append(w.result.Largest, privproto.UsageFile{Path: path, Size: stat.Size})
			if len(w.result.Largest) >= 4*w.limit {
				w.trim()
			}
		case unix.S_IFDIR:
			if depth+1 >= maxUsageDepth {
				w.result.Truncated = true
				continue
			}
			w.descend(dirFD, name, path, depth+1)
		}
	}
}

func (w *usageWalker) descend(parentFD int, name, path string, depth int) {
	childFD, err := openBeneath(parentFD, name, unix.O_PATH|unix.O_DIRECTORY)
	if err != nil {
		return
	}
	defer unix.Close(childFD)
	names, err := readDirNames(childFD)
	if err != nil {
		return
	}
	w.walk(childFD, path, names, depth)
}

func (w *usageWalker) trim() {
	slices.SortFunc(w.result.Largest, func(a, b privproto.UsageFile) int {
		return cmp.Or(cmp.Compare(b.Size, a.Size), cmp.Compare(a.Path, b.Path))
	})
	if len(w.result.Largest) > w.limit {
		w.result.Largest = w.result.Largest[:w.limit]
	}
}
