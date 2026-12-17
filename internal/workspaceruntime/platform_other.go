//go:build !linux

package workspaceruntime

func platformSupported() bool { return false }
