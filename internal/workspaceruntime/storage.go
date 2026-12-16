package workspaceruntime

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"strings"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/fileid"
)

type StorageKind string

const (
	StorageShared  StorageKind = "shared"
	StorageRuntime StorageKind = "runtime"
	StorageHome    StorageKind = "home"
)

// StorageRoot is supplied by the server, never by the HTTP caller. Workspace
// roots classify the reserved runtime subtree separately from shared files.
type StorageRoot struct {
	Path      string
	Kind      StorageKind
	Workspace bool
	Optional  bool
}

type StorageBytes struct {
	State        string  `json:"state"`
	LogicalBytes *uint64 `json:"logicalBytes"`
}

type StorageUsage struct {
	MeasuredAt      time.Time         `json:"measuredAt"`
	Enforcement     string            `json:"enforcement"`
	Shared          StorageBytes      `json:"shared"`
	Runtime         StorageBytes      `json:"runtime"`
	Home            StorageBytes      `json:"home"`
	SkippedSymlinks uint64            `json:"skippedSymlinks"`
	Filesystems     []StorageCapacity `json:"filesystems"`
}

// Accounting measures logical regular-file lengths, not allocated blocks. A
// measurement is a live scan, not an atomic snapshot. No quota is inferred.
type Accounting struct {
	Now func() time.Time
	// Capacity overrides only the OS capacity probe, never file accounting.
	Capacity func(*os.Root) (FilesystemSpace, error)
}

func (a Accounting) Measure(ctx context.Context, roots []StorageRoot) StorageUsage {
	zero := func() StorageBytes { n := uint64(0); return StorageBytes{State: "measured", LogicalBytes: &n} }
	result := StorageUsage{MeasuredAt: a.Now().UTC(), Enforcement: "unbounded", Shared: StorageBytes{State: "not-scoped"}, Runtime: StorageBytes{State: "not-scoped"}, Home: StorageBytes{State: "not-scoped"}, Filesystems: []StorageCapacity{}}
	buckets := map[StorageKind]*StorageBytes{StorageShared: &result.Shared, StorageRuntime: &result.Runtime, StorageHome: &result.Home}
	for _, source := range roots {
		*buckets[source.Kind] = zero()
		if source.Workspace {
			result.Runtime = zero()
		}
	}
	seen := make(map[fileid.Identity]bool)
	for _, source := range roots {
		root, err := OpenDirectory(source.Path)
		if err != nil && source.Optional && errors.Is(err, os.ErrNotExist) {
			continue
		}
		capacity := StorageCapacity{Kind: source.Kind, State: "unavailable"}
		if err == nil {
			probe := a.Capacity
			if probe == nil {
				probe = filesystemSpace
			}
			space, capacityErr := probe(root)
			if capacityErr == nil && space.TotalBytes > 0 && space.AvailableBytes <= space.TotalBytes {
				utilization := float64(space.TotalBytes-space.AvailableBytes) / float64(space.TotalBytes)
				capacity = StorageCapacity{Kind: source.Kind, State: "measured", TotalBytes: &space.TotalBytes, AvailableBytes: &space.AvailableBytes, Utilization: &utilization, Warning: utilization >= 0.9}
			}
		}
		result.Filesystems = append(result.Filesystems, capacity)
		if err == nil {
			err = fs.WalkDir(root.FS(), ".", func(path string, entry fs.DirEntry, walkErr error) error {
				if walkErr != nil {
					return walkErr
				}
				if err := ctx.Err(); err != nil {
					return err
				}
				if entry.Type()&os.ModeSymlink != 0 {
					result.SkippedSymlinks++
					return nil
				}
				if entry.IsDir() {
					return nil
				}
				info, err := entry.Info()
				if err != nil {
					return err
				}
				if !info.Mode().IsRegular() {
					return nil
				}
				id, ok := fileid.FromInfo(info)
				if !ok {
					return errors.ErrUnsupported
				}
				if seen[id] {
					return nil
				}
				seen[id] = true
				kind := source.Kind
				if source.Workspace && strings.HasPrefix(path, ".omo/webchat-runtime/") {
					kind = StorageRuntime
				}
				if bucket := buckets[kind]; bucket.LogicalBytes != nil {
					*bucket.LogicalBytes += uint64(info.Size())
				}
				return nil
			})
			err = errors.Join(err, root.Close())
		}
		if err != nil {
			// A partial sum is not a measurement; never substitute zero for failure.
			*buckets[source.Kind] = StorageBytes{State: "unavailable"}
			if source.Workspace {
				result.Runtime = StorageBytes{State: "unavailable"}
			}
		}
	}
	return result
}
