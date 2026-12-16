package privproto

import (
	"path/filepath"
	"strings"
)

// PrivatePath recognizes runtime and native private-history containers, including relative paths
// from descriptor-pinned walkers. Other .omo configuration remains accessible.
func PrivatePath(path string) bool {
	parts := strings.Split(filepath.ToSlash(filepath.Clean(path)), "/")
	for i, part := range parts {
		if part != ".omo" {
			continue
		}
		if i+1 < len(parts) && parts[i+1] == "webchat-runtime" {
			return true
		}
		if i+3 < len(parts) && parts[i+1] == "agent" && parts[i+2] == "sessions" && (parts[i+3] == "webchat-runtime" || parts[i+3] == "webchat-private") {
			return true
		}
	}
	return false
}
