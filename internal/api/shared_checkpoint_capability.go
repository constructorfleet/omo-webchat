package api

import "slices"

func supportsSharedCheckpoint(capabilities []string) bool {
	return slices.Contains(capabilities, "shared_checkpoint_v1") &&
		slices.Contains(capabilities, "workspace_runtime_v1")
}
