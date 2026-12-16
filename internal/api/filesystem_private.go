package api

import (
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

// Listings must filter aliases as well as the reserved names. Filesystem
// ownership remains the authority when another UID races a namespace change.
func privateFilesystemPath(path string) bool {
	if privproto.PrivatePath(path) {
		return true
	}
	resolved, err := filepath.EvalSymlinks(path)
	return err == nil && privproto.PrivatePath(resolved)
}
