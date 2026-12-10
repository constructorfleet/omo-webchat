package aws

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
)

type ssoFlow struct {
	mu         sync.Mutex
	step       toolauth.Step
	done       chan struct{}
	closeOnce  sync.Once
	cancel     context.CancelFunc
	client     *awssso.Client
	state      awssso.State
	deviceCode string
	interval   time.Duration
	after      func(time.Duration) <-chan time.Time
	now        func() time.Time
	store      func(context.Context, awssso.State) error
}

func (adapter *Adapter) beginSSO(
	ctx context.Context,
	subject toolauth.Subject,
	fields toolauth.Fields,
) (toolauth.Flow, error) {
	state := awssso.State{
		Version: 1, Profile: fields["profile"].Reveal(),
		StartURL: fields["startUrl"].Reveal(), SSORegion: fields["ssoRegion"].Reveal(),
		AccountID: fields["accountId"].Reveal(), RoleName: fields["roleName"].Reveal(),
		Region: fields["region"].Reveal(),
	}
	registration, err := adapter.sso.Register(ctx, state.SSORegion)
	if err != nil {
		return nil, errors.Join(toolauth.ErrExternal, err)
	}
	if registration.ClientID == "" || registration.ClientSecret == "" ||
		registration.ClientSecretExpiresAt <= adapter.now().Unix() {
		return nil, toolauth.ErrExternal
	}
	state.ClientID = registration.ClientID
	state.ClientSecret = registration.ClientSecret
	state.ClientSecretExpiresAt = registration.ClientSecretExpiresAt
	device, err := adapter.sso.StartDevice(ctx, state)
	if err != nil {
		return nil, errors.Join(toolauth.ErrExternal, err)
	}
	if device.DeviceCode == "" || device.UserCode == "" || device.VerificationURI == "" ||
		device.ExpiresIn <= 0 {
		return nil, toolauth.ErrExternal
	}
	interval := time.Duration(device.Interval) * time.Second
	if interval <= 0 {
		interval = 5 * time.Second
	}
	flowCtx, cancel := context.WithCancel(adapter.context)
	flow := &ssoFlow{
		step: toolauth.Step{
			Kind: toolauth.StepDevice, URL: device.VerificationURI,
			UserCode: device.UserCode, PollAfterMs: int(interval / time.Millisecond),
			ExpiresAt: adapter.now().Add(time.Duration(device.ExpiresIn) * time.Second),
		},
		done: make(chan struct{}), cancel: cancel, client: adapter.sso,
		state: state, deviceCode: device.DeviceCode, interval: interval,
		after: adapter.after, now: adapter.now,
		store: func(ctx context.Context, state awssso.State) error {
			return adapter.controller.SetAWSSSOAuth(ctx, subject.UserID, state)
		},
	}
	if device.VerificationURIComplete != "" {
		flow.step.URL = device.VerificationURIComplete
	}
	go flow.poll(flowCtx)
	return flow, nil
}

func (flow *ssoFlow) poll(ctx context.Context) {
	for {
		token, err := flow.client.DeviceToken(ctx, flow.state, flow.deviceCode)
		if err == nil {
			if token.AccessToken == "" || token.ExpiresIn <= 0 {
				flow.finish(toolauth.StepFailed, "sso_failed")
				return
			}
			flow.state.AccessToken = token.AccessToken
			flow.state.RefreshToken = token.RefreshToken
			flow.state.AccessTokenExpiresAt = flow.now().Add(time.Duration(token.ExpiresIn) * time.Second)
			if flow.store(ctx, flow.state) != nil {
				flow.finish(toolauth.StepFailed, "sso_failed")
				return
			}
			flow.finish(toolauth.StepDone, "")
			return
		}
		var apiErr *awssso.APIError
		if !errors.As(err, &apiErr) {
			flow.finish(toolauth.StepFailed, "sso_failed")
			return
		}
		switch apiErr.Code {
		case "authorization_pending":
		case "slow_down":
			flow.interval += 5 * time.Second
		case "expired_token", "access_denied":
			flow.finish(toolauth.StepFailed, apiErr.Code)
			return
		default:
			flow.finish(toolauth.StepFailed, "sso_failed")
			return
		}
		select {
		case <-flow.after(flow.interval):
		case <-ctx.Done():
			flow.finish(toolauth.StepFailed, "cancelled")
			return
		}
	}
}

func (flow *ssoFlow) Step() toolauth.Step {
	flow.mu.Lock()
	defer flow.mu.Unlock()
	return flow.step
}

func (flow *ssoFlow) Resume(context.Context, toolauth.Fields) error {
	return toolauth.ErrUnsupported
}

func (flow *ssoFlow) Cancel(context.Context) error {
	flow.cancel()
	flow.finish(toolauth.StepFailed, "cancelled")
	return nil
}

func (flow *ssoFlow) Done() <-chan struct{} { return flow.done }

func (flow *ssoFlow) finish(kind toolauth.StepKind, code string) {
	flow.mu.Lock()
	flow.step.Kind = kind
	flow.step.Error = code
	flow.mu.Unlock()
	flow.closeOnce.Do(func() {
		flow.cancel()
		close(flow.done)
	})
}
