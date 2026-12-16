//go:build !linux

package workspaceruntime

import "os"

// Managed runtime requires the platform's verified no-follow/ACL backend.
func OpenDirectory(string) (*os.Root, error) { return nil, ErrUnsupported }
