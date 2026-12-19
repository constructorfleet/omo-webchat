//go:build !runtimeqa_slow_guest

package api

import "time"

const approvedRuntimeReadyTimeout = 17 * time.Second
