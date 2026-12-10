package toolauth

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"testing"
	"time"
)

func TestServiceValidatesAndRedactsOneShotFields(t *testing.T) {
	adapter := &oneShotAdapter{testAdapter: testAdapter{descriptor: testDescriptor("github")}}
	registry, err := NewRegistry(adapter)
	if err != nil {
		t.Fatal(err)
	}
	service, err := NewService(registry, nil)
	if err != nil {
		t.Fatal(err)
	}
	const secret = "github_pat_private_marker_0123456789"
	state, err := service.Submit(context.Background(), Subject{UserID: "alice"}, "github", "token", map[string]string{
		"token": secret,
	})
	if err != nil {
		t.Fatal(err)
	}
	if adapter.received["token"].Reveal() != secret || adapter.received["token"].String() != "[redacted]" {
		t.Fatal("adapter did not receive a redacted secret value")
	}
	encoded, err := json.Marshal(state)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) == "" || contains(string(encoded), secret) {
		t.Fatalf("state exposed secret: %s", encoded)
	}
	if _, err := service.Submit(
		context.Background(), Subject{UserID: "alice"}, "github", "token",
		map[string]string{"token": secret, "command": "sh"},
	); !errors.Is(err, ErrInvalid) {
		t.Fatalf("unknown field error = %v, want invalid", err)
	}
}

func TestServiceInteractiveFlowOwnershipBusyCompletionAndExpiry(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	flow := newTestFlow(Step{Kind: StepPrompt, Fields: []FieldSpec{{
		Name: "code", Kind: FieldText, Required: true,
	}}})
	adapter := &interactiveAdapter{
		testAdapter: testAdapter{descriptor: ToolDescriptor{
			ID: "glab", Available: true,
			Methods: []MethodDescriptor{{
				ID: "device", Interaction: InteractionInteractive,
			}},
		}},
		flow: flow,
	}
	registry, err := NewRegistry(adapter)
	if err != nil {
		t.Fatal(err)
	}
	service, err := NewService(registry, func() time.Time { return now })
	if err != nil {
		t.Fatal(err)
	}
	subject := Subject{UserID: "alice"}
	id, step, err := service.Begin(context.Background(), subject, "glab", "device", nil)
	if err != nil || step.Kind != StepPrompt || step.ExpiresAt.IsZero() {
		t.Fatalf("begin = %q %+v %v", id, step, err)
	}
	if _, _, err := service.Begin(context.Background(), subject, "glab", "device", nil); !errors.Is(err, ErrFlowBusy) {
		t.Fatalf("second begin error = %v, want busy", err)
	}
	if _, err := service.FlowStep(Subject{UserID: "bob"}, "glab", id); !errors.Is(err, ErrNotFound) {
		t.Fatalf("cross-user flow error = %v, want not found", err)
	}
	if _, err := service.FlowResume(
		context.Background(), subject, "glab", id, map[string]string{"code": "1234"},
	); err != nil {
		t.Fatal(err)
	}
	close(flow.done)
	successor := newTestFlow(Step{Kind: StepPrompt})
	adapter.flow = successor
	if _, _, err := service.Begin(context.Background(), subject, "glab", "device", nil); err != nil {
		t.Fatalf("completed flow stayed busy: %v", err)
	}
	if !service.flows.Busy(subject.UserID, "glab") {
		t.Fatal("active successor flow was released by completed predecessor")
	}
	if _, _, err := service.Begin(context.Background(), subject, "glab", "device", nil); !errors.Is(err, ErrFlowBusy) {
		t.Fatalf("third begin error = %v, want busy", err)
	}
	if err := successor.Cancel(context.Background()); err != nil {
		t.Fatal(err)
	}

	expiring := newTestFlow(Step{Kind: StepDevice})
	adapter.flow = expiring
	id, _, err = service.Begin(context.Background(), Subject{UserID: "carol"}, "glab", "device", nil)
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(16 * time.Minute)
	if _, err := service.FlowStep(Subject{UserID: "carol"}, "glab", id); !errors.Is(err, ErrFlowExpired) {
		t.Fatalf("expired flow error = %v, want expired", err)
	}
}

func TestValueCannotBeSerialized(t *testing.T) {
	_, err := json.Marshal(NewValue("secret", true))
	if !errors.Is(err, ErrInvalid) {
		t.Fatalf("marshal error = %v, want invalid", err)
	}
}

type oneShotAdapter struct {
	testAdapter
	received Fields
}

func (adapter *oneShotAdapter) Submit(_ context.Context, _ Subject, method MethodID, fields Fields) (State, error) {
	adapter.received = fields
	adapter.state = State{Identities: []Identity{{Key: "default", Method: method}}}
	return adapter.state, nil
}

type interactiveAdapter struct {
	testAdapter
	flow Flow
}

func (adapter *interactiveAdapter) Begin(_ context.Context, _ Subject, _ MethodID, _ Fields) (Flow, error) {
	return adapter.flow, nil
}

type testFlow struct {
	mu        sync.Mutex
	step      Step
	done      chan struct{}
	cancelled bool
}

func newTestFlow(step Step) *testFlow {
	return &testFlow{step: step, done: make(chan struct{})}
}

func (flow *testFlow) Step() Step {
	flow.mu.Lock()
	defer flow.mu.Unlock()
	return flow.step
}

func (flow *testFlow) Resume(_ context.Context, fields Fields) error {
	flow.mu.Lock()
	defer flow.mu.Unlock()
	if fields["code"].Reveal() == "" {
		return ErrInvalid
	}
	flow.step = Step{Kind: StepDone}
	return nil
}

func (flow *testFlow) Cancel(_ context.Context) error {
	flow.mu.Lock()
	defer flow.mu.Unlock()
	if !flow.cancelled {
		flow.cancelled = true
		close(flow.done)
	}
	return nil
}

func (flow *testFlow) Done() <-chan struct{} { return flow.done }

func contains(value, substring string) bool {
	for index := 0; index+len(substring) <= len(value); index++ {
		if value[index:index+len(substring)] == substring {
			return true
		}
	}
	return false
}
