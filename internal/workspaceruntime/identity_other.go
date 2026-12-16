//go:build !linux && !darwin

package workspaceruntime

import "os"

func fileIdentity(os.FileInfo) (FileIdentity, error) { return FileIdentity{}, ErrUnsupported }
func checkOwner(os.FileInfo) error                   { return ErrUnsupported }
