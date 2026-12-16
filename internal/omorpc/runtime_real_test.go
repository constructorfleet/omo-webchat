package omorpc

import (
	"os"
	"testing"
	"time"
)

func TestRuntimeContractSealedInstallationQA(t *testing.T) {
	command := os.Getenv("OMORPC_RUNTIME_QA_LAUNCHER")
	if command == "" {
		return
	}
	// Given: the actual approved sealed distribution, not a synthesized manifest.
	contract, err := LoadApprovedRuntime(command)
	if err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	// When: production performs its complete seal inventory.
	err = contract.verify(t.Context())
	// Then: every payload file matches the pinned manifest.
	t.Logf("full seal: entries=%d elapsed=%s", len(contract.files), time.Since(start))
	if err != nil {
		t.Fatal(err)
	}
}
