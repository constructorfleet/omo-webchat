package api

import (
	"context"
	"testing"
	"time"
)

func TestRuntimeTTL_managedSweeperStopsWithServerContext(t *testing.T) {
	// Given
	ctx, cancel := context.WithCancel(t.Context())
	server := &Server{}
	ticks := make(chan time.Time)
	done := make(chan struct{})
	go func() {
		server.runWorkspaceRuntimeSweeper(ctx, ticks)
		close(done)
	}()

	// When
	cancel()

	// Then
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("runtime sweeper did not stop with the server context")
	}
}
