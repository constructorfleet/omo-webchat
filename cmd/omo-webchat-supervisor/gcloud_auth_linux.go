//go:build linux

package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"path/filepath"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func (s *Server) gcloudAuthAs(ctx context.Context, a privproto.GCloudAuthArgs) (any, error) {
	acct, err := s.managedAccount(a.Username)
	if err != nil {
		return nil, err
	}
	groups, err := s.accounts.GroupIDs(a.Username)
	if err != nil {
		return nil, err
	}
	spec := gcloudCommand{
		account: acct, groups: groups, home: filepath.Join(s.cfg.HomesDir, a.Username),
		helper: s.helperExe,
	}
	switch a.Action {
	case privproto.GCloudAuthLogin:
		return s.startGCloud(ctx, a, spec)
	case privproto.GCloudAuthResume:
		return s.resumeGCloud(ctx, a, spec)
	case privproto.GCloudAuthCancel:
		session, err := s.gcloudSession(a)
		if err != nil {
			return nil, err
		}
		if session != nil {
			session.cancel()
			<-session.done
		}
		return privproto.GCloudAuthResult{}, nil
	case privproto.GCloudAuthRevoke:
		spec.args = []string{"auth", "revoke", a.Account, "--quiet"}
		_, err := s.runGCloud(ctx, spec)
		return privproto.GCloudAuthResult{}, err
	default:
		return nil, reject("invalid gcloud action")
	}
}

func (s *Server) startGCloud(
	ctx context.Context,
	a privproto.GCloudAuthArgs,
	spec gcloudCommand,
) (privproto.GCloudAuthResult, error) {
	spec.args = []string{"auth", "login", "--no-launch-browser"}
	switch a.Method {
	case privproto.GCloudLoginOAuth:
	case privproto.GCloudLoginWorkforce:
		spec.args = append(spec.args, "--login-config="+filepath.Join(
			spec.home, ".config", "omo-webchat", "tool-auth", "gcloud.login-config.json",
		))
	default:
		return privproto.GCloudAuthResult{}, reject("invalid gcloud method")
	}
	table := s.gcloud
	table.mu.Lock()
	for _, session := range table.sessions {
		if session.username == a.Username {
			table.mu.Unlock()
			return privproto.GCloudAuthResult{}, reject("gcloud login already running")
		}
	}
	life, cancel := context.WithTimeout(context.WithoutCancel(ctx), gcloudSessionTTL)
	output := &gcloudOutput{prompt: make(chan struct{}), cancel: cancel}
	cmd := table.makeCommand(life, spec)
	cmd.Stdout, cmd.Stderr = output, output
	stdin, err := cmd.StdinPipe()
	if err != nil {
		cancel()
		table.mu.Unlock()
		return privproto.GCloudAuthResult{}, fmt.Errorf("gcloud stdin: %w", err)
	}
	if err := cmd.Start(); err != nil {
		stdin.Close()
		cancel()
		table.mu.Unlock()
		return privproto.GCloudAuthResult{}, fmt.Errorf("start gcloud: %w", err)
	}
	session := &gcloudSession{
		id: randomHex(16), username: a.Username, cmd: cmd, stdin: stdin,
		output: output, cancel: cancel, done: make(chan struct{}),
	}
	table.sessions[session.id] = session
	table.mu.Unlock()
	go table.reap(session)
	select {
	case <-output.prompt:
		loginURL, err := output.loginURL()
		if err != nil {
			cancel()
			<-session.done
			return privproto.GCloudAuthResult{}, err
		}
		return privproto.GCloudAuthResult{SessionID: session.id, URL: loginURL}, nil
	case <-session.done:
		return privproto.GCloudAuthResult{}, errors.New("gcloud exited before code prompt")
	case <-ctx.Done():
		cancel()
		<-session.done
		return privproto.GCloudAuthResult{}, ctx.Err()
	}
}

func (s *Server) gcloudSession(a privproto.GCloudAuthArgs) (*gcloudSession, error) {
	table := s.gcloud
	table.mu.Lock()
	defer table.mu.Unlock()
	session := table.sessions[a.SessionID]
	if session == nil || session.username != a.Username {
		return nil, nil
	}
	switch a.Action {
	case privproto.GCloudAuthResume:
		if session.resumed {
			return nil, reject("gcloud session already resumed")
		}
		session.resumed = true
	case privproto.GCloudAuthCancel:
	case privproto.GCloudAuthLogin, privproto.GCloudAuthRevoke:
		return nil, reject("invalid session action")
	}
	return session, nil
}

func (s *Server) resumeGCloud(
	ctx context.Context,
	a privproto.GCloudAuthArgs,
	spec gcloudCommand,
) (privproto.GCloudAuthResult, error) {
	session, err := s.gcloudSession(a)
	if err != nil {
		return privproto.GCloudAuthResult{}, err
	}
	if session == nil {
		return privproto.GCloudAuthResult{}, reject("gcloud session not found")
	}
	_, writeErr := io.WriteString(session.stdin, a.Code+"\n")
	closeErr := session.stdin.Close()
	if err := errors.Join(writeErr, closeErr); err != nil {
		session.cancel()
		<-session.done
		return privproto.GCloudAuthResult{}, fmt.Errorf("gcloud code input: %w", err)
	}
	select {
	case <-session.done:
		if session.err != nil {
			return privproto.GCloudAuthResult{}, errors.New("gcloud authentication failed")
		}
	case <-ctx.Done():
		session.cancel()
		<-session.done
		return privproto.GCloudAuthResult{}, ctx.Err()
	}
	spec.args = []string{"auth", "list", "--filter=status:ACTIVE", "--format=value(account)"}
	output, err := s.runGCloud(ctx, spec)
	if err != nil {
		return privproto.GCloudAuthResult{}, err
	}
	active, err := output.activeAccount()
	return privproto.GCloudAuthResult{Account: active}, err
}

func (s *Server) runGCloud(ctx context.Context, spec gcloudCommand) (*gcloudOutput, error) {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	output := &gcloudOutput{prompt: make(chan struct{}), cancel: cancel}
	cmd := s.gcloud.makeCommand(ctx, spec)
	cmd.Stdout, cmd.Stderr = output, output
	if err := cmd.Run(); err != nil {
		return nil, errors.New("gcloud command failed")
	}
	return output, nil
}
