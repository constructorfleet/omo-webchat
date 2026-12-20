package workspaceruntime

import (
	"path/filepath"
	"strings"
)

// StateRootForCWD projects the fixed primary namespace from a server-owned chat
// CWD. This is read placement only; admission and cleanup use registry identities.
func StateRootForCWD(cwd string) (string, bool) {
	if !filepath.IsAbs(cwd) || filepath.Clean(cwd) != cwd {
		return "", false
	}
	marker := string(filepath.Separator) + filepath.Join(".omo", "webchat-runtime", "v1") + string(filepath.Separator)
	at := strings.LastIndex(cwd, marker)
	if at < 0 {
		return "", false
	}
	start := at + len(marker)
	parts := strings.Split(cwd[start:], string(filepath.Separator))
	if len(parts) != 6 || parts[2] != "generations" || parts[4] != "worktrees" || parts[5] != "primary" {
		return "", false
	}
	for _, id := range []string{parts[0], parts[1], parts[3]} {
		if !identifier.MatchString(id) {
			return "", false
		}
	}
	return filepath.Join(cwd[:start], parts[0], parts[1], "state"), true
}
