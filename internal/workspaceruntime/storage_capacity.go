package workspaceruntime

// FilesystemSpace is advisory filesystem capacity, not a user/project limit.
// AvailableBytes is space available to an unprivileged process, so utilization
// includes reserved blocks. No value is an enforcement guarantee.
type FilesystemSpace struct {
	TotalBytes     uint64
	AvailableBytes uint64
}

type StorageCapacity struct {
	Kind           StorageKind `json:"kind"`
	State          string      `json:"state"`
	TotalBytes     *uint64     `json:"totalBytes"`
	AvailableBytes *uint64     `json:"availableBytes"`
	Utilization    *float64    `json:"utilization"`
	Warning        bool        `json:"warning"`
}
