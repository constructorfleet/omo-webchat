package projecthooks

import "testing"

func TestObserverHooksUseNonBlockingFailurePolicies(t *testing.T) {
	t.Parallel()

	for _, hook := range Definitions() {
		if hook.Type != TypeObserver {
			continue
		}
		if hook.FailurePolicy != FailureContinue && hook.FailurePolicy != FailureQueue {
			t.Errorf("observer hook %q has blocking failure policy %q", hook.ID, hook.FailurePolicy)
		}
	}
}

func TestGuardHooksUseBlockingFailurePolicy(t *testing.T) {
	t.Parallel()

	for _, hook := range Definitions() {
		if hook.Type != TypeGuard {
			continue
		}
		if hook.FailurePolicy != FailureBlock {
			t.Errorf("guard hook %q has non-blocking failure policy %q", hook.ID, hook.FailurePolicy)
		}
	}
}
