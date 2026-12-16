package omorpc

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestRuntimeContractHidesUnnegotiatedReconnectEpoch(t *testing.T) {
	// Given: a validated client, with the next protocol response held by an event.
	contract := runtimeFixture(t)
	requested := make(chan struct{})
	release := make(chan struct{})
	var requests atomic.Int32
	client, err := DialWithConfig(t.Context(), "wire", Config{RuntimeContract: contract, Dial: runtimeWire(t, func() ProtocolInfo {
		if requests.Add(1) > 1 {
			close(requested)
			<-release
		}
		return fixtureProtocol(contract)
	})})
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	var once sync.Once
	finish := func() { once.Do(func() { close(release) }) }
	defer finish()
	old, _ := client.CurrentEpoch()
	client.FenceEpoch(old)
	done := make(chan error, 1)
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
	defer cancel()
	// When: reconnect has a transport but has not received/validated identity.
	go func() { done <- client.EnsureConnected(ctx) }()
	select {
	case <-requested:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	// Then: neither the tentative epoch nor its stream is published.
	token, events := client.CurrentEpoch()
	if token.epoch != nil || client.EpochCurrent(token) {
		t.Error("tentative epoch is publicly current")
	}
	select {
	case _, ok := <-events:
		if ok {
			t.Error("unvalidated event escaped")
		}
	default:
		t.Error("tentative event stream exposed")
	}
	// Release before awaiting the exact reconnect completion signal.
	finish()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
}
