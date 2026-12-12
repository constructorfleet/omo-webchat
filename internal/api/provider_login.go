// allow: SIZE_OK — Provider login flows and one-shot RPC share one user-held engine lifecycle.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/auth"
	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
	"github.com/DevNewbie1826/omo-webchat/internal/wscontract"
)

var (
	ErrProviderLoginConflict = errors.New("provider login already active for user")
	ErrProviderLoginBusy     = errors.New("provider login already active for another user")
	ErrProviderCallbackBusy  = errors.New("provider callback address is already in use")
	ErrProviderPromptRefused = errors.New("provider prompt answer refused")
	ErrProviderLoginClosed   = errors.New("provider login manager is closed")
	ErrProviderLogin         = errors.New("provider login failed")
)

// ProviderLoginStarted is the sign-in page a started login sends the user to.
// LocalCallback marks a provider that redirects to a loopback address on the
// server: a remote browser cannot reach it, so the user finishes by pasting
// the redirect address into the provider's manual-code prompt.
type ProviderLoginStarted struct {
	URL           string
	LocalCallback bool
}

// ProviderRPCClient is the RPC surface used by provider login operations.
type ProviderRPCClient interface {
	Call(context.Context, omorpc.Command) (*omorpc.Response, error)
	Notify(context.Context, omorpc.Notification) error
	Events() <-chan *omorpc.Event
	Close() error
}

// ProviderLoginEngine is the leased engine surface used by provider flows.
// Run adapts engines.Engine.Client, DialAttach and Done into these fields.
type ProviderLoginEngine struct {
	Client     ProviderRPCClient
	DialAttach func(context.Context) (ProviderRPCClient, error)
	Done       <-chan struct{}
	Home       string
}

// ProviderAPIKeyLogin contains one user's provider key credentials.
type ProviderAPIKeyLogin struct {
	Provider string
	Key      string
	Region   string
}

// ProviderLogoutRequest selects an optional credential slot to remove.
type ProviderLogoutRequest struct {
	Provider string
	SlotID   string
}

// ProviderEngineAcquire leases the authenticated user's engine until release.
type ProviderEngineAcquire func(context.Context, string) (ProviderLoginEngine, func(), error)

// ProviderFrameBroadcast sends a provider frame to the target user's sockets.
type ProviderFrameBroadcast func(string, wscontract.ServerFrame)

// ProviderCredentialsChanged refreshes user state after credentials change.
type ProviderCredentialsChanged func(context.Context, string) error

type ProviderLoginManagerConfig struct {
	Acquire   ProviderEngineAcquire
	Broadcast ProviderFrameBroadcast
	Recompose ProviderCredentialsChanged
}

// ProviderLoginManager owns provider RPC flows and their engine leases.
type ProviderLoginManager struct {
	acquire   ProviderEngineAcquire
	broadcast ProviderFrameBroadcast
	recompose ProviderCredentialsChanged
	ctx       context.Context
	cancel    context.CancelFunc
	mu        sync.Mutex
	wg        sync.WaitGroup
	flows     map[string]*providerLoginFlow
	exclusive map[string]string
	closed    bool
}

type providerLoginFlow struct {
	userID    string
	provider  string
	attached  ProviderRPCClient
	sessionID string
	cleanup   func(context.Context) error
	release   func()
	ctx       context.Context
	cancel    context.CancelFunc
	started   chan providerLoginResult
	done      chan struct{}
	once      sync.Once
	mu        sync.Mutex
	prompts   map[string]providerPrompt
	manager   *ProviderLoginManager
	exclusive bool
	// localCallback is only touched by readEvents' goroutine.
	localCallback bool
}

func providerSession(ctx context.Context, client ProviderRPCClient, home string, attach bool) (string, func(context.Context) error, error) {
	response, err := client.Call(ctx, omorpc.ListSessions{})
	if err != nil || response == nil || !response.Success {
		return "", nil, providerRPCFailure("list_sessions", err, response, "")
	}
	var data struct {
		Sessions []struct {
			SessionID        string `json:"sessionId"`
			DurableSessionID string `json:"durableSessionId"`
			Status           string `json:"status"`
		} `json:"sessions"`
	}
	if err := json.Unmarshal(response.Data, &data); err != nil {
		return "", nil, providerRPCFailure("list_sessions response", err, nil, "")
	}
	for _, session := range data.Sessions {
		if session.Status == "opening" || session.Status == "closing" ||
			session.Status == "unloaded" || session.Status == "closed" {
			continue
		}
		if session.SessionID == "" {
			return "", nil, providerRPCFailure("list_sessions response", errors.New("session id is empty"), nil, "")
		}
		if !attach {
			return session.SessionID, func(context.Context) error { return nil }, nil
		}
		if session.DurableSessionID != "" {
			response, err := client.Call(ctx, omorpc.AttachSession{
				SessionID: session.SessionID, DurableSessionID: session.DurableSessionID,
			})
			// A settled rejection means the engine has no attachment commands at
			// all: senpi 2026.9.29-5 (omo 5.1.4) answers "Unknown command:
			// attach_session" and ships no detach_connection either. Provider
			// commands only need a session to route through, so such engines
			// run them on a dedicated temporary session below. A transport
			// failure lands there too: the open fails and surfaces the error.
			if err == nil && response != nil && response.Success {
				return session.SessionID, func(cleanupCtx context.Context) error {
					response, err := client.Call(cleanupCtx, omorpc.DetachConnection{})
					if err != nil || response == nil || !response.Success {
						return providerRPCFailure("detach_connection", err, response, "")
					}
					return nil
				}, nil
			}
		}
		// No durable id to attach with, or the engine refused the attachment:
		// run the provider command on a short-lived session of our own.
		return openProviderSession(ctx, client, home)
	}
	return openProviderSession(ctx, client, home)
}

// openProviderSession starts a short-lived session for one provider command
// and closes it afterwards. Engines without attachment commands get their
// provider writes routed this way even while live sessions exist.
func openProviderSession(ctx context.Context, client ProviderRPCClient, home string) (string, func(context.Context) error, error) {
	if home == "" {
		return "", nil, providerRPCFailure("open_session", errors.New("engine home directory is empty"), nil, "")
	}
	response, err := client.Call(ctx, omorpc.OpenSession{CWD: home})
	if err != nil || response == nil || !response.Success {
		return "", nil, providerRPCFailure("open_session", err, response, "")
	}
	var opened omorpc.OpenSessionData
	if err := json.Unmarshal(response.Data, &opened); err != nil {
		return "", nil, providerRPCFailure("open_session response", err, nil, "")
	}
	if opened.SessionID == "" {
		return "", nil, providerRPCFailure("open_session response", errors.New("session id is empty"), nil, "")
	}
	return opened.SessionID, func(cleanupCtx context.Context) error {
		response, err := client.Call(cleanupCtx, omorpc.CloseSession{SessionID: opened.SessionID})
		if err != nil || response == nil || !response.Success {
			return providerRPCFailure("close_session", err, response, "")
		}
		return nil
	}, nil
}

func cleanupProviderSession(ctx context.Context, cleanup func(context.Context) error) error {
	cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return cleanup(cleanupCtx)
}

type providerLoginResult struct {
	started ProviderLoginStarted
	err     error
}

type providerPrompt struct {
	id      string
	kind    string
	options []string
}

// NewProviderLoginManager builds a manager for per-user provider operations.
func NewProviderLoginManager(ctx context.Context, config ProviderLoginManagerConfig) *ProviderLoginManager {
	ctx, cancel := context.WithCancel(ctx)
	return &ProviderLoginManager{
		acquire: config.Acquire, broadcast: config.Broadcast, recompose: config.Recompose,
		ctx: ctx, cancel: cancel, flows: make(map[string]*providerLoginFlow),
		exclusive: make(map[string]string),
	}
}

func exclusiveProvider(provider string) bool {
	return strings.EqualFold(provider, "devin")
}

func (m *ProviderLoginManager) reserveProvider(userID, provider string) error {
	if !exclusiveProvider(provider) {
		return nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if owner := m.exclusive[strings.ToLower(provider)]; owner != "" {
		if owner == userID {
			return ErrProviderLoginConflict
		}
		return ErrProviderLoginBusy
	}
	m.exclusive[strings.ToLower(provider)] = userID
	return nil
}

func (m *ProviderLoginManager) releaseProvider(userID, provider string) {
	if !exclusiveProvider(provider) {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	key := strings.ToLower(provider)
	if m.exclusive[key] == userID {
		delete(m.exclusive, key)
	}
}

func (m *ProviderLoginManager) acquireForUser(ctx context.Context, userID string) (ProviderLoginEngine, func(), error) {
	m.mu.Lock()
	closed := m.closed
	m.mu.Unlock()
	if closed {
		return ProviderLoginEngine{}, nil, ErrProviderLoginClosed
	}
	engine, release, err := m.acquire(ctx, userID)
	if err != nil {
		return ProviderLoginEngine{}, nil, providerRPCFailure("acquire engine", err, nil, "")
	}
	return engine, release, nil
}

func (m *ProviderLoginManager) List(ctx context.Context, principal auth.Principal) (json.RawMessage, error) {
	engine, release, err := m.acquireForUser(ctx, principal.UserID)
	if err != nil {
		return nil, err
	}
	defer release()
	sessionID, cleanup, err := providerSession(ctx, engine.Client, engine.Home, false)
	if err != nil {
		return nil, err
	}
	response, err := engine.Client.Call(ctx, omorpc.GetAuthProviders{SessionID: sessionID})
	cleanupErr := cleanupProviderSession(ctx, cleanup)
	if err != nil || response == nil || !response.Success {
		return nil, providerRPCFailure("get_auth_providers", err, response, "")
	}
	if cleanupErr != nil {
		return nil, providerRPCFailure("provider session cleanup", cleanupErr, nil, "")
	}
	return append(json.RawMessage(nil), response.Data...), nil
}

// LoginStart starts an OAuth login and waits for its sign-in URL. Prompts the
// provider raises before that URL (an account name, a login method) reach the
// user over the provider socket while this call waits.
func (m *ProviderLoginManager) LoginStart(ctx context.Context, principal auth.Principal, provider string) (ProviderLoginStarted, error) {
	if err := m.reserveProvider(principal.UserID, provider); err != nil {
		return ProviderLoginStarted{}, err
	}
	reserved := exclusiveProvider(provider)
	releaseReservation := true
	defer func() {
		if releaseReservation && reserved {
			m.releaseProvider(principal.UserID, provider)
		}
	}()
	engine, release, err := m.acquireForUser(ctx, principal.UserID)
	if err != nil {
		return ProviderLoginStarted{}, err
	}
	attached, err := engine.DialAttach(ctx)
	if err != nil {
		release()
		return ProviderLoginStarted{}, providerRPCFailure("attach_connection", err, nil, "")
	}
	sessionID, cleanup, err := providerSession(ctx, attached, engine.Home, true)
	if err != nil {
		_ = attached.Close()
		release()
		return ProviderLoginStarted{}, err
	}
	flowCtx, cancel := context.WithCancel(m.ctx)
	flow := &providerLoginFlow{
		userID: principal.UserID, provider: provider, attached: attached,
		sessionID: sessionID, cleanup: cleanup,
		release: release, ctx: flowCtx, cancel: cancel,
		started: make(chan providerLoginResult, 1), done: make(chan struct{}),
		prompts: make(map[string]providerPrompt), manager: m,
		exclusive: reserved,
	}
	m.mu.Lock()
	if m.closed {
		m.mu.Unlock()
		return ProviderLoginStarted{}, flow.releaseBeforeStart(ErrProviderLoginClosed)
	}
	if m.flows[principal.UserID] != nil {
		m.mu.Unlock()
		return ProviderLoginStarted{}, flow.releaseBeforeStart(ErrProviderLoginConflict)
	}
	m.flows[principal.UserID] = flow
	m.wg.Add(1)
	m.mu.Unlock()
	releaseReservation = false

	go func() {
		defer m.wg.Done()
		flow.readEvents(engine.Done)
	}()
	response, err := attached.Call(ctx, omorpc.LoginStart{SessionID: sessionID, Provider: provider})
	if err != nil || response == nil || !response.Success {
		flow.finish(false)
		return ProviderLoginStarted{}, providerRPCFailure("login_start", err, response, "")
	}
	select {
	case result := <-flow.started:
		return result.started, result.err
	case <-flow.done:
		select {
		case result := <-flow.started:
			return result.started, result.err
		default:
			return ProviderLoginStarted{}, providerRPCFailure("login_start", nil, nil, "")
		}
	case <-ctx.Done():
		if flow.requestCancel(flow.ctx) != nil {
			flow.finish(false)
		}
		return ProviderLoginStarted{}, providerRPCFailure("login_start", ctx.Err(), nil, "")
	}
}

func (f *providerLoginFlow) releaseBeforeStart(result error) error {
	if err := cleanupProviderSession(f.ctx, f.cleanup); err != nil {
		result = errors.Join(result, providerRPCFailure("provider session cleanup", err, nil, ""))
	}
	f.cancel()
	if err := f.attached.Close(); err != nil {
		result = errors.Join(result, providerRPCFailure("close provider connection", err, nil, ""))
	}
	// Free the provider before the engine lease: a lease release is what lets
	// the next login proceed, so it must find the provider available.
	if f.exclusive {
		f.manager.releaseProvider(f.userID, f.provider)
	}
	f.release()
	return result
}

func (m *ProviderLoginManager) LoginAPIKey(ctx context.Context, principal auth.Principal, login ProviderAPIKeyLogin) error {
	engine, release, err := m.acquireForUser(ctx, principal.UserID)
	if err != nil {
		return err
	}
	attached, err := engine.DialAttach(ctx)
	if err != nil {
		release()
		return providerRPCFailure("attach_connection", err, nil, "")
	}
	sessionID, cleanup, err := providerSession(ctx, attached, engine.Home, true)
	if err != nil {
		_ = attached.Close()
		release()
		return err
	}
	response, callErr := attached.Call(ctx, omorpc.LoginAPIKey{
		SessionID: sessionID, Provider: login.Provider, Key: login.Key, Region: login.Region,
	})
	cleanupErr := cleanupProviderSession(ctx, cleanup)
	closeErr := attached.Close()
	release()
	var failures []error
	if callErr != nil || response == nil || !response.Success {
		failures = append(failures, providerRPCFailure("login_api_key", callErr, response, login.Key))
	}
	if cleanupErr != nil {
		failures = append(failures, providerRPCFailure("provider session cleanup", cleanupErr, nil, login.Key))
	}
	if closeErr != nil {
		failures = append(failures, providerRPCFailure("close provider connection", closeErr, nil, login.Key))
	}
	if len(failures) > 0 {
		return errors.Join(failures...)
	}
	if m.recompose != nil {
		if err := m.recompose(ctx, principal.UserID); err != nil {
			return providerRPCFailure("recompose settings", err, nil, login.Key)
		}
	}
	return nil
}

func (m *ProviderLoginManager) Logout(ctx context.Context, principal auth.Principal, request ProviderLogoutRequest) error {
	engine, release, err := m.acquireForUser(ctx, principal.UserID)
	if err != nil {
		return err
	}
	attached, err := engine.DialAttach(ctx)
	if err != nil {
		release()
		return providerRPCFailure("attach_connection", err, nil, "")
	}
	sessionID, cleanup, err := providerSession(ctx, attached, engine.Home, true)
	if err != nil {
		_ = attached.Close()
		release()
		return err
	}
	response, callErr := attached.Call(ctx, omorpc.Logout{
		SessionID: sessionID, Provider: request.Provider, SlotID: request.SlotID,
	})
	cleanupErr := cleanupProviderSession(ctx, cleanup)
	closeErr := attached.Close()
	release()
	var failures []error
	if callErr != nil || response == nil || !response.Success {
		failures = append(failures, providerRPCFailure("logout", callErr, response, ""))
	}
	if cleanupErr != nil {
		failures = append(failures, providerRPCFailure("provider session cleanup", cleanupErr, nil, ""))
	}
	if closeErr != nil {
		failures = append(failures, providerRPCFailure("close provider connection", closeErr, nil, ""))
	}
	if len(failures) > 0 {
		return errors.Join(failures...)
	}
	if m.recompose != nil {
		if err := m.recompose(ctx, principal.UserID); err != nil {
			return providerRPCFailure("recompose settings", err, nil, "")
		}
	}
	return nil
}

func (m *ProviderLoginManager) Cancel(ctx context.Context, principal auth.Principal) error {
	m.mu.Lock()
	flow := m.flows[principal.UserID]
	m.mu.Unlock()
	if flow == nil {
		return ErrProviderPromptRefused
	}
	if err := flow.requestCancel(ctx); err != nil {
		return err
	}
	select {
	case <-flow.done:
		return nil
	case <-ctx.Done():
		return providerRPCFailure("login_cancel", ctx.Err(), nil, "")
	}
}

func (m *ProviderLoginManager) Answer(ctx context.Context, answer wsbridge.ProviderPromptAnswer) error {
	m.mu.Lock()
	flow := m.flows[answer.Principal.UserID]
	m.mu.Unlock()
	if flow == nil {
		return ErrProviderPromptRefused
	}
	flow.mu.Lock()
	prompt, ok := flow.prompts[answer.RequestID]
	if !ok {
		flow.mu.Unlock()
		return ErrProviderPromptRefused
	}
	if prompt.kind == "select" && !containsProviderOption(prompt.options, answer.Value) {
		flow.mu.Unlock()
		return ErrProviderPromptRefused
	}
	delete(flow.prompts, answer.RequestID)
	flow.mu.Unlock()
	value, err := json.Marshal(answer.Value)
	if err != nil {
		return ErrProviderPromptRefused
	}
	if err := flow.attached.Notify(ctx, omorpc.ExtensionUIResponse{
		SessionID: flow.sessionID, ID: prompt.id, Value: value,
	}); err != nil {
		return providerRPCFailure("extension_ui_response", err, nil, "")
	}
	return nil
}

func (m *ProviderLoginManager) Shutdown(ctx context.Context) error {
	m.mu.Lock()
	m.closed = true
	m.cancel()
	flows := make([]*providerLoginFlow, 0, len(m.flows))
	for _, flow := range m.flows {
		flows = append(flows, flow)
	}
	m.mu.Unlock()
	var failures []error
	for _, flow := range flows {
		if err := flow.requestCancel(ctx); err != nil {
			failures = append(failures, err)
		}
		flow.finish(false)
	}
	m.wg.Wait()
	return errors.Join(failures...)
}

func (f *providerLoginFlow) requestCancel(ctx context.Context) error {
	response, err := f.attached.Call(ctx, omorpc.LoginCancel{
		SessionID: f.sessionID, Provider: f.provider,
	})
	if err != nil || response == nil || !response.Success {
		return providerRPCFailure("login_cancel", err, response, "")
	}
	return nil
}

func (f *providerLoginFlow) readEvents(engineDone <-chan struct{}) {
	for {
		select {
		case event, ok := <-f.attached.Events():
			if !ok {
				f.finish(false)
				return
			}
			f.handleEvent(event)
		case <-engineDone:
			f.finish(false)
			return
		case <-f.ctx.Done():
			return
		}
	}
}

func (f *providerLoginFlow) handleEvent(event *omorpc.Event) {
	switch event.Type {
	case "auth_login_url":
		var payload struct {
			Provider string `json:"provider"`
			URL      string `json:"url"`
		}
		if json.Unmarshal(event.Raw, &payload) != nil || payload.Provider != f.provider {
			return
		}
		started := ProviderLoginStarted{URL: payload.URL, LocalCallback: f.localCallback || localCallback(payload.URL)}
		select {
		case f.started <- providerLoginResult{started: started}:
		default:
		}
	case "auth_login_progress":
		var payload struct {
			Provider string `json:"provider"`
			Text     string `json:"text"`
		}
		if json.Unmarshal(event.Raw, &payload) == nil && payload.Provider == f.provider &&
			loginProgressHasLocalCallback(payload.Text) {
			f.localCallback = true
		}
	case "extension_ui_request":
		f.prompt(event.Raw)
	case "auth_login_end":
		var payload struct {
			Provider string `json:"provider"`
			Success  bool   `json:"success"`
			Error    string `json:"error"`
		}
		if json.Unmarshal(event.Raw, &payload) == nil && payload.Provider == f.provider {
			if !payload.Success {
				loginErr := error(ErrProviderLogin)
				if strings.Contains(payload.Error, "EADDRINUSE") || strings.Contains(payload.Error, "59653") {
					loginErr = fmt.Errorf("%w: command auth_login_end: %s", ErrProviderCallbackBusy, payload.Error)
				} else if payload.Error != "" {
					loginErr = providerRPCFailure("auth_login_end", errors.New(payload.Error), nil, "")
				}
				select {
				case f.started <- providerLoginResult{err: loginErr}:
				default:
				}
			}
			f.finish(payload.Success)
		}
	}
}

func (f *providerLoginFlow) prompt(raw json.RawMessage) {
	var payload struct {
		ID          string   `json:"id"`
		Method      string   `json:"method"`
		Title       string   `json:"title"`
		Placeholder string   `json:"placeholder"`
		Kind        string   `json:"kind"`
		PromptType  string   `json:"promptType"`
		InputType   string   `json:"inputType"`
		Options     []string `json:"options"`
	}
	if json.Unmarshal(raw, &payload) != nil || payload.ID == "" {
		return
	}
	if payload.Method != "input" && payload.Method != "select" {
		return
	}
	kind := "text"
	if payload.Method == "select" {
		kind = "select"
	} else {
		hint := strings.ToLower(payload.Kind + " " + payload.PromptType + " " + payload.InputType)
		promptText := strings.ToLower(payload.Title + " " + payload.Placeholder)
		switch {
		case strings.Contains(hint, "secret"):
			kind = "secret"
		case strings.Contains(hint, "manual") || strings.Contains(promptText, "manual code") ||
			(strings.Contains(promptText, "paste") && strings.Contains(promptText, "code")):
			kind = "manual_code"
		}
	}
	f.mu.Lock()
	f.prompts[payload.ID] = providerPrompt{id: payload.ID, kind: kind, options: append([]string(nil), payload.Options...)}
	f.mu.Unlock()
	if f.manager.broadcast != nil {
		f.manager.broadcast(f.userID, wscontract.ProviderPromptFrame{
			Type: "provider.prompt", Provider: f.provider, RequestID: payload.ID,
			Kind: kind, Message: payload.Title, Options: payload.Options,
		})
	}
}

func (f *providerLoginFlow) finish(success bool) {
	f.once.Do(func() {
		cleanupErr := cleanupProviderSession(f.ctx, f.cleanup)
		f.cancel()
		closeErr := f.attached.Close()
		// Retire the flow and its provider reservation before the engine lease,
		// so a login that starts once the lease is released is not refused.
		f.manager.mu.Lock()
		delete(f.manager.flows, f.userID)
		if f.exclusive && f.manager.exclusive[strings.ToLower(f.provider)] == f.userID {
			delete(f.manager.exclusive, strings.ToLower(f.provider))
		}
		f.manager.mu.Unlock()
		f.release()
		if success && f.manager.recompose != nil {
			if f.manager.recompose(f.manager.ctx, f.userID) != nil {
				success = false
			}
		}
		if cleanupErr != nil || closeErr != nil {
			success = false
		}
		if f.manager.broadcast != nil {
			f.manager.broadcast(f.userID, wscontract.ProviderLoginFrame{
				Type: "provider.login", Provider: f.provider, Success: success,
			})
		}
		close(f.done)
	})
}

func localCallback(raw string) bool {
	if isLoopbackCallback(raw) {
		return true
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return false
	}
	return isLoopbackCallback(parsed.Query().Get("redirect_uri"))
}

func loginProgressHasLocalCallback(text string) bool {
	for _, field := range strings.Fields(text) {
		address := strings.Trim(field, `"'<>.,;:()`)
		if isLoopbackCallback(address) {
			return true
		}
	}
	return false
}

func isLoopbackCallback(raw string) bool {
	parsed, err := url.Parse(raw)
	if err != nil {
		return false
	}
	host := parsed.Hostname()
	if host == "" {
		host, _, err = net.SplitHostPort(raw)
		if err != nil {
			host = raw
		}
	}
	if host == "localhost" {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

func containsProviderOption(options []string, value string) bool {
	for _, option := range options {
		if option == value {
			return true
		}
	}
	return false
}
