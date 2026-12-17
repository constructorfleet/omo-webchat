package workspaceruntime_test

import (
	"errors"
	"os"
	"path/filepath"
	goruntime "runtime"
	"testing"
	"time"

	runtime "github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestStorageUsage_marks_unrequested_scopes_unmeasured(t *testing.T) {
	// Given
	root := t.TempDir()
	// When
	usage := (runtime.Accounting{Now: time.Now}).Measure(t.Context(), []runtime.StorageRoot{{Path: root, Kind: runtime.StorageHome}})
	// Then
	if usage.Shared.State != "not-scoped" || usage.Shared.LogicalBytes != nil || usage.Runtime.State != "not-scoped" || usage.Runtime.LogicalBytes != nil {
		t.Fatalf("unscanned scope presented as measured: %+v", usage)
	}
}

func TestStorageUsage_capacity_pressure_is_advisory(t *testing.T) {
	for _, available := range []uint64{11, 10, 9} {
		t.Run(time.Duration(available).String(), func(t *testing.T) {
			// Given: a real root and a controlled filesystem-capacity boundary.
			root := t.TempDir()
			// When
			usage := (runtime.Accounting{Now: time.Now, Capacity: func(*os.Root) (runtime.FilesystemSpace, error) {
				return runtime.FilesystemSpace{TotalBytes: 100, AvailableBytes: available}, nil
			}}).Measure(t.Context(), []runtime.StorageRoot{{Path: root, Kind: runtime.StorageHome}})
			// Then
			if len(usage.Filesystems) != 1 {
				t.Fatalf("filesystem measurements = %+v", usage.Filesystems)
			}
			capacity := usage.Filesystems[0]
			if goruntime.GOOS != "linux" {
				if capacity.State != "unavailable" || capacity.TotalBytes != nil || capacity.AvailableBytes != nil || capacity.Utilization != nil || usage.Enforcement != "unbounded" {
					t.Fatalf("unsupported platform capacity: %+v", capacity)
				}
				return
			}
			if capacity.State != "measured" || capacity.TotalBytes == nil || *capacity.TotalBytes != 100 || capacity.AvailableBytes == nil || *capacity.AvailableBytes != available || capacity.Utilization == nil || capacity.Warning != (available <= 10) || usage.Enforcement != "unbounded" {
				t.Fatalf("capacity: %+v", capacity)
			}
		})
	}
}

func TestStorageUnavailable_preserves_unknown_capacity_and_usage(t *testing.T) {
	for _, missing := range []bool{false, true} {
		t.Run(map[bool]string{false: "capacity-error", true: "root-error"}[missing], func(t *testing.T) {
			// Given
			root := t.TempDir()
			if missing {
				root = filepath.Join(root, "missing")
			}
			// When
			usage := (runtime.Accounting{Now: time.Now, Capacity: func(*os.Root) (runtime.FilesystemSpace, error) {
				return runtime.FilesystemSpace{}, errors.ErrUnsupported
			}}).Measure(t.Context(), []runtime.StorageRoot{{Path: root, Kind: runtime.StorageHome}})
			// Then: unknown is not represented as a measured zero.
			capacity := usage.Filesystems[0]
			if capacity.State != "unavailable" || capacity.TotalBytes != nil || capacity.AvailableBytes != nil || capacity.Utilization != nil {
				t.Fatalf("invented capacity: %+v", capacity)
			}
			if missing && (usage.Home.State != "unavailable" || usage.Home.LogicalBytes != nil) {
				t.Fatalf("invented usage: %+v", usage.Home)
			}
		})
	}
}

func TestStorageUsage_attributes_logical_bytes_without_links(t *testing.T) {
	// Given: distinct shared/runtime/home bytes, a hard link and an escaping symlink.
	root := t.TempDir()
	workspace, home := filepath.Join(root, "workspace"), filepath.Join(root, "home")
	put(t, filepath.Join(workspace, "public"), "12345")
	put(t, filepath.Join(workspace, ".omo/webchat-runtime/v1/alice/chat/artifact"), "1234567")
	put(t, filepath.Join(home, "private"), "12345678901")
	put(t, filepath.Join(root, "outside/secret"), "not authorized")
	if err := os.Link(filepath.Join(workspace, "public"), filepath.Join(workspace, "duplicate")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(root, "outside"), filepath.Join(workspace, "escape")); err != nil {
		t.Fatal(err)
	}
	measured := time.Date(2026, 12, 13, 12, 0, 0, 0, time.UTC)
	// When
	usage := (runtime.Accounting{Now: func() time.Time { return measured }}).Measure(t.Context(), []runtime.StorageRoot{{Path: workspace, Kind: runtime.StorageShared, Workspace: true}, {Path: home, Kind: runtime.StorageHome}})
	// Then: one inode once; no symlink target bytes and no paths in the report.
	if goruntime.GOOS != "linux" {
		if usage.Shared.State != "unavailable" || usage.Shared.LogicalBytes != nil || usage.Runtime.LogicalBytes != nil || usage.Home.LogicalBytes != nil ||
			usage.Enforcement != "unbounded" || !usage.MeasuredAt.Equal(measured) {
			t.Fatalf("unsupported platform usage: %+v", usage)
		}
		return
	}
	if usage.Shared.LogicalBytes == nil || *usage.Shared.LogicalBytes != 5 || usage.Runtime.LogicalBytes == nil || *usage.Runtime.LogicalBytes != 7 || usage.Home.LogicalBytes == nil || *usage.Home.LogicalBytes != 11 {
		t.Fatalf("attribution: %+v", usage)
	}
	if usage.Enforcement != "unbounded" || !usage.MeasuredAt.Equal(measured) || usage.SkippedSymlinks != 1 {
		t.Fatalf("measurement: %+v", usage)
	}
}
