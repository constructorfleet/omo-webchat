package session

import (
	"errors"
	"fmt"
)

// SharedQuiescence proves that a native route has no work that could cross a
// controller handoff. Unknown or retained work fails closed.
func (s *Session) SharedQuiescence() error {
	s.lifecycleMu.Lock()
	defer s.lifecycleMu.Unlock()
	return s.quiescenceLocked()
}

func (s *Session) quiescenceLocked() error {
	if s.closed || s.closing {
		return fmt.Errorf("%w: route is closing", ErrSharedNotQuiescent)
	}
	if s.resumable || s.invalidated || s.quarantineErr != nil ||
		s.activityHydrationPending || s.abortInFlight || s.enrolledAttached || s.mainAttached ||
		s.activeLocked() || s.recoveryWorkLocked() || s.childWorkRunningLocked() {
		return fmt.Errorf("%w: active turn or child work", ErrSharedNotQuiescent)
	}
	if len(s.pendingApprovals) != 0 {
		return fmt.Errorf("%w: pending approval", ErrSharedNotQuiescent)
	}
	if s.engineQueue.PendingMessageCount != 0 || len(s.engineQueue.Ordered) != 0 {
		return fmt.Errorf("%w: native queue", ErrSharedNotQuiescent)
	}
	if s.sendOwner.unsettled() {
		return fmt.Errorf("%w: unresolved send operation", ErrSharedNotQuiescent)
	}
	return nil
}

func (owner *sendOperationOwner) unsettled() bool {
	if owner == nil {
		return false
	}
	if owner.activeDetached.Load() != 0 || owner.unresolvedWriteCount.Load() != 0 {
		return true
	}
	owner.mu.Lock()
	defer owner.mu.Unlock()
	if owner.detachedMutations != 0 {
		return true
	}
	for _, operation := range owner.operations {
		if operation.phase != sendOperationTerminal || errors.Is(operation.err, ErrSendOutcomeUnknown) {
			return true
		}
	}
	return false
}
