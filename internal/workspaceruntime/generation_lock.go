package workspaceruntime

func generationLockName(record Record) string {
	return ".runtime-generation-" + record.Profile.Generation + ".lock"
}
