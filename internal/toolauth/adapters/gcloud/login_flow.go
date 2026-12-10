package gcloud

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

type loginFlow struct {
	mu         sync.Mutex
	step       toolauth.Step
	done       chan struct{}
	closeOnce  sync.Once
	controller Controller
	userID     string
	input      accounts.GCloudLoginInput
	sessionID  string
}

func newLoginFlow(
	adapter *Adapter,
	userID string,
	input accounts.GCloudLoginInput,
	session accounts.GCloudLoginSession,
) *loginFlow {
	return &loginFlow{
		step: toolauth.Step{
			Kind: toolauth.StepPrompt, URL: session.URL,
			Fields: []toolauth.FieldSpec{{
				Name: "code", Kind: toolauth.FieldSecret, Required: true, MaxBytes: 2048,
			}},
			ExpiresAt: adapter.now().Add(10 * time.Minute),
		},
		done: make(chan struct{}), controller: adapter.controller,
		userID: userID, input: input, sessionID: session.SessionID,
	}
}

func (flow *loginFlow) Step() toolauth.Step {
	flow.mu.Lock()
	defer flow.mu.Unlock()
	return flow.step
}

func (flow *loginFlow) Resume(ctx context.Context, fields toolauth.Fields) error {
	_, err := flow.controller.ResumeGCloudLogin(
		ctx, flow.userID, accounts.GCloudLoginResumeInput{
			Method: flow.input.Method, Project: flow.input.Project,
			SessionID: flow.sessionID, Code: fields["code"].Reveal(),
		},
	)
	if errors.Is(err, accounts.ErrToolAuthInvalid) {
		return toolauth.ErrInvalid
	}
	if err != nil {
		flow.finish(toolauth.StepFailed, "login_failed")
		return errors.Join(toolauth.ErrExternal, err)
	}
	flow.finish(toolauth.StepDone, "")
	return nil
}

func (flow *loginFlow) Cancel(ctx context.Context) error {
	err := flow.controller.CancelGCloudLogin(ctx, flow.userID, flow.sessionID)
	flow.finish(toolauth.StepFailed, "cancelled")
	if err != nil {
		return errors.Join(toolauth.ErrExternal, err)
	}
	return nil
}

func (flow *loginFlow) Done() <-chan struct{} { return flow.done }

func (flow *loginFlow) finish(kind toolauth.StepKind, code string) {
	flow.mu.Lock()
	flow.step.Kind = kind
	flow.step.Error = code
	flow.mu.Unlock()
	flow.closeOnce.Do(func() { close(flow.done) })
}
