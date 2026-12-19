package wsbridge

import (
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
)

// The deadline is the behavior under test: a long session's engine resume
// runs past the history budget, and only the open budget may end it.
func TestCreateOpenOutlastsHistoryBudget(t *testing.T) {
	h := newInPlaceBridgeHarness(t, "slow-open")
	h.bridge.cfg.HistoryTimeout = 100 * time.Millisecond
	release := h.daemon.BlockHandler(omorpc.CmdOpenSession)
	defer release()
	conn, frames := h.connect(t)

	writeClient(t, conn, map[string]any{"type": "chat.create", "wsId": "ws-1", "chatId": "slow-open"})
	<-time.After(4 * h.bridge.cfg.HistoryTimeout)
	release()

	ready := frames.next(t, "ready")
	if ready["sessionId"] != "slow-open" {
		t.Fatalf("ready = %v, want the slow chat opened", ready)
	}
}
