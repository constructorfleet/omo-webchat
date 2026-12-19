//go:build runtimeqa && linux

package api

import "testing"

func TestRuntimeUIDSharedLifecycleQA(t *testing.T) {
	h := newRuntimeUIDSharedQA(t)
	h.verifyStartupACLReplay(t)
	private := h.createPrivateChat(t)
	h.verifyPrivateAccessAndCleanup(t, private)
	h.addBobToProjects(t)
	h.verifyACLReplayAndPrivateIsolation(t, private)
	h.retryTeamWorkspaceAndVerifyACL(t)

	shared := h.openSharedChat(t)
	h.verifyBobRunsOnBobEngine(t, shared)
	h.verifyAliceReturnsToHerNativeSession(t, shared)
	h.verifyRevokedQueueNeverExecutes(t, shared)
	h.deleteBobAndVerifyUIDRetirement(t)
	h.writeVerificationReceipt(t)
}
