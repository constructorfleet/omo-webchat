package api

import (
	"context"
	"time"
)

func (s *Server) runWorkspaceRuntimeSweeper(ctx context.Context, ticks <-chan time.Time) {
	for {
		select {
		case <-ctx.Done():
			return
		case _, ok := <-ticks:
			if !ok {
				return
			}
			if s.runtimes == nil {
				continue
			}
			if err := s.runtimes.Sweep(ctx); err != nil && s.logger != nil {
				s.logger.Warn("workspace runtime retention sweep retained uncertain work", "err", err)
			}
		}
	}
}

func (s *Server) startWorkspaceRuntimeSweeper(ctx context.Context) func() {
	if s.runtimes == nil {
		return func() {}
	}
	if err := s.runtimes.Reconcile(ctx); err != nil && s.logger != nil {
		s.logger.Warn("workspace runtime startup reconciliation retained uncertain work", "err", err)
	}
	ticker := time.NewTicker(24 * time.Hour)
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.runWorkspaceRuntimeSweeper(ctx, ticker.C)
	}()
	return func() {
		ticker.Stop()
		<-done
	}
}
