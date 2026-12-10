package glab

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

const deviceGrant = "urn:ietf:params:oauth:grant-type:device_code"

type deviceAuthorization struct {
	DeviceCode              string `json:"device_code"`
	UserCode                string `json:"user_code"`
	VerificationURI         string `json:"verification_uri"`
	VerificationURIComplete string `json:"verification_uri_complete"`
	ExpiresIn               int    `json:"expires_in"`
	Interval                int    `json:"interval"`
}

type tokenResponse struct {
	AccessToken string `json:"access_token"`
	Error       string `json:"error"`
}

type deviceFlow struct {
	mu         sync.Mutex
	step       toolauth.Step
	done       chan struct{}
	closeOnce  sync.Once
	cancel     context.CancelFunc
	client     *http.Client
	tokenURL   string
	clientID   string
	deviceCode string
	interval   time.Duration
	after      func(time.Duration) <-chan time.Time
	store      func(context.Context, string) error
}

func (adapter *Adapter) beginDevice(
	ctx context.Context,
	subject toolauth.Subject,
	fields toolauth.Fields,
) (toolauth.Flow, error) {
	baseURL, err := gitLabBaseURL(fields["host"].Reveal())
	if err != nil {
		return nil, err
	}
	device, err := adapter.requestDevice(
		ctx, baseURL, fields["clientId"].Reveal(), fields["scope"].Reveal(),
	)
	if err != nil {
		return nil, err
	}
	interval := time.Duration(device.Interval) * time.Second
	if interval <= 0 {
		interval = 5 * time.Second
	}
	flowCtx, cancel := context.WithCancel(adapter.context)
	flow := &deviceFlow{
		step: toolauth.Step{
			Kind: toolauth.StepDevice, URL: device.VerificationURI,
			UserCode: device.UserCode, PollAfterMs: int(interval / time.Millisecond),
			ExpiresAt: adapter.now().Add(time.Duration(device.ExpiresIn) * time.Second),
		},
		done: make(chan struct{}), cancel: cancel, client: adapter.client,
		tokenURL: baseURL + "/oauth/token", clientID: fields["clientId"].Reveal(),
		deviceCode: device.DeviceCode, interval: interval, after: adapter.after,
		store: func(ctx context.Context, token string) error {
			return adapter.controller.SetGlabDeviceAuth(
				ctx, subject.UserID, fields["host"].Reveal(), token,
			)
		},
	}
	if device.VerificationURIComplete != "" {
		flow.step.URL = device.VerificationURIComplete
	}
	go flow.poll(flowCtx)
	return flow, nil
}

func (adapter *Adapter) requestDevice(
	ctx context.Context,
	baseURL string,
	clientID string,
	scope string,
) (deviceAuthorization, error) {
	var result deviceAuthorization
	values := url.Values{"client_id": {clientID}, "scope": {scope}}
	if err := adapter.postForm(ctx, baseURL+"/oauth/authorize_device", values, &result); err != nil {
		return result, err
	}
	if result.DeviceCode == "" || result.UserCode == "" || result.VerificationURI == "" ||
		result.ExpiresIn <= 0 {
		return result, fmt.Errorf("%w: invalid GitLab device response", toolauth.ErrExternal)
	}
	return result, nil
}

func (adapter *Adapter) postForm(
	ctx context.Context,
	endpoint string,
	values url.Values,
	target any,
) error {
	request, err := http.NewRequestWithContext(
		ctx, http.MethodPost, endpoint, strings.NewReader(values.Encode()),
	)
	if err != nil {
		return fmt.Errorf("%w: create GitLab OAuth request: %w", toolauth.ErrExternal, err)
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response, err := adapter.client.Do(request)
	if err != nil {
		return fmt.Errorf("%w: GitLab OAuth request: %w", toolauth.ErrExternal, err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("%w: GitLab OAuth status %d", toolauth.ErrExternal, response.StatusCode)
	}
	decoder := json.NewDecoder(io.LimitReader(response.Body, 64<<10))
	if err := decoder.Decode(target); err != nil {
		return fmt.Errorf("%w: decode GitLab OAuth response: %w", toolauth.ErrExternal, err)
	}
	return nil
}

func (flow *deviceFlow) poll(ctx context.Context) {
	for {
		result, err := flow.pollOnce(ctx)
		if err != nil {
			flow.finish(toolauth.StepFailed, "oauth_failed")
			return
		}
		switch result.Error {
		case "":
			if result.AccessToken == "" || flow.store(ctx, result.AccessToken) != nil {
				flow.finish(toolauth.StepFailed, "oauth_failed")
				return
			}
			flow.finish(toolauth.StepDone, "")
			return
		case "authorization_pending":
		case "slow_down":
			flow.interval += 5 * time.Second
		case "expired_token", "access_denied":
			flow.finish(toolauth.StepFailed, result.Error)
			return
		default:
			flow.finish(toolauth.StepFailed, "oauth_failed")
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

func (flow *deviceFlow) pollOnce(ctx context.Context) (tokenResponse, error) {
	var result tokenResponse
	values := url.Values{
		"grant_type":  {deviceGrant},
		"device_code": {flow.deviceCode},
		"client_id":   {flow.clientID},
	}
	request, err := http.NewRequestWithContext(
		ctx, http.MethodPost, flow.tokenURL, strings.NewReader(values.Encode()),
	)
	if err != nil {
		return result, err
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response, err := flow.client.Do(request)
	if err != nil {
		return result, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 500 {
		return result, fmt.Errorf("GitLab token status %d", response.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&result); err != nil {
		return result, err
	}
	return result, nil
}

func (flow *deviceFlow) Step() toolauth.Step {
	flow.mu.Lock()
	defer flow.mu.Unlock()
	return flow.step
}

func (flow *deviceFlow) Resume(context.Context, toolauth.Fields) error {
	return toolauth.ErrUnsupported
}

func (flow *deviceFlow) Cancel(context.Context) error {
	flow.cancel()
	flow.finish(toolauth.StepFailed, "cancelled")
	return nil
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

func gitLabBaseURL(raw string) (string, error) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil ||
		(parsed.Path != "" && parsed.Path != "/") || parsed.RawQuery != "" || parsed.Fragment != "" {
		return "", errors.Join(toolauth.ErrInvalid, err)
	}
	return "https://" + strings.ToLower(parsed.Host), nil
}
