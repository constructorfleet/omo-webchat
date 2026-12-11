package github

import (
	"context"
	"sync"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

const githubPollInterval = time.Second

func (adapter *Adapter) beginDevice(
	ctx context.Context,
	subject toolauth.Subject,
) (toolauth.Flow, error) {
	session, err := adapter.controller.BeginGitHubLogin(ctx, subject.UserID)
	if err != nil {
		return nil, err
	}
	flowCtx, cancel := context.WithCancel(adapter.context)
	flow := &deviceFlow{
		step: toolauth.Step{
			Kind: toolauth.StepDevice, URL: session.URL, UserCode: session.UserCode,
			PollAfterMs: int(githubPollInterval / time.Millisecond),
			ExpiresAt:   adapter.now().Add(15 * time.Minute),
		},
		done: make(chan struct{}), cancel: cancel,
		controller: adapter.controller, userID: subject.UserID,
		sessionID: session.SessionID, after: adapter.after,
	}
	go flow.poll(flowCtx)
	return flow, nil
}

type deviceFlow struct {
	mu         sync.Mutex
	step       toolauth.Step
	done       chan struct{}
	closeOnce  sync.Once
	cancel     context.CancelFunc
	controller Controller
	userID     string
	sessionID  string
	after      func(time.Duration) <-chan time.Time
}

func (flow *deviceFlow) poll(ctx context.Context) {
	for {
		select {
		case <-flow.after(githubPollInterval):
		case <-ctx.Done():
			flow.finish(toolauth.StepFailed, "cancelled")
			return
		}
		state, err := flow.controller.PollGitHubLogin(ctx, flow.userID, flow.sessionID)
		if err != nil {
			flow.finish(toolauth.StepFailed, "oauth_failed")
			return
		}
		if state.Done {
			if state.Authenticated {
				flow.finish(toolauth.StepDone, "")
			} else {
				flow.finish(toolauth.StepFailed, "oauth_failed")
			}
			return
		}
	}
}

func (flow *deviceFlow) Step() toolauth.Step {
	flow.mu.Lock()
	defer flow.mu.Unlock()
	return flow.step
}

func (flow *deviceFlow) Resume(context.Context, toolauth.Fields) error {
	return toolauth.ErrUnsupported
}

func (flow *deviceFlow) Cancel(ctx context.Context) error {
	err := flow.controller.CancelGitHubLogin(ctx, flow.userID, flow.sessionID)
	flow.finish(toolauth.StepFailed, "cancelled")
	return err
}

func (flow *deviceFlow) Done() <-chan struct{} { return flow.done }

func (flow *deviceFlow) finish(kind toolauth.StepKind, code string) {
	flow.mu.Lock()
	flow.step.Kind = kind
	flow.step.Error = code
	flow.mu.Unlock()
	flow.closeOnce.Do(func() {
		flow.cancel()
		close(flow.done)
	})
}
