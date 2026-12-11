//go:build linux

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func (s *Server) githubAuthAs(
	ctx context.Context,
	args privproto.GitHubAuthArgs,
) (any, error) {
	acct, err := s.managedAccount(args.Username)
	if err != nil {
		return nil, err
	}
	groups, err := s.accounts.GroupIDs(args.Username)
	if err != nil {
		return nil, err
	}
	spec := githubCommand{
		account: acct, groups: groups, home: filepath.Join(s.cfg.HomesDir, args.Username),
		helper: s.helperExe, gh: s.tools.gh,
	}
	switch args.Action {
	case privproto.GitHubAuthLogin:
		return s.startGitHubAuth(ctx, args, spec)
	case privproto.GitHubAuthPoll:
		return s.pollGitHubAuth(args)
	case privproto.GitHubAuthCancel:
		return s.cancelGitHubAuth(args)
	case privproto.GitHubAuthStatus:
		return s.statusGitHubAuth(ctx, spec)
	case privproto.GitHubAuthLogout:
		return s.logoutGitHubAuth(ctx, spec)
	default:
		return nil, reject("invalid GitHub auth action")
	}
}

func (s *Server) startGitHubAuth(
	ctx context.Context,
	args privproto.GitHubAuthArgs,
	spec githubCommand,
) (privproto.GitHubAuthResult, error) {
	spec.args = []string{
		"auth", "login", "--web", "--git-protocol", "https", "--skip-ssh-key", "--expiring",
	}
	table := s.github
	table.mu.Lock()
	for id, session := range table.sessions {
		if session.username != args.Username {
			continue
		}
		select {
		case <-session.done:
			delete(table.sessions, id)
		default:
			table.mu.Unlock()
			return privproto.GitHubAuthResult{}, reject("GitHub login already running")
		}
	}
	life, cancel := context.WithTimeout(context.WithoutCancel(ctx), githubAuthSessionTTL)
	output := &githubAuthOutput{prompt: make(chan struct{}), cancel: cancel}
	command := table.makeCommand(life, spec)
	command.Stdout, command.Stderr = output, output
	if err := command.Start(); err != nil {
		cancel()
		table.mu.Unlock()
		return privproto.GitHubAuthResult{}, errors.New("could not start GitHub CLI login")
	}
	session := &githubAuthSession{
		id: randomHex(16), username: args.Username, cmd: command,
		cancel: cancel, done: make(chan struct{}),
	}
	table.sessions[session.id] = session
	table.mu.Unlock()
	go table.reap(session)

	select {
	case <-output.prompt:
		loginURL, userCode, err := output.loginDetails()
		if err != nil {
			cancel()
			<-session.done
			table.mu.Lock()
			delete(table.sessions, session.id)
			table.mu.Unlock()
			return privproto.GitHubAuthResult{}, err
		}
		return privproto.GitHubAuthResult{
			SessionID: session.id, URL: loginURL, UserCode: userCode,
		}, nil
	case <-session.done:
		table.mu.Lock()
		delete(table.sessions, session.id)
		table.mu.Unlock()
		return privproto.GitHubAuthResult{}, errors.New("GitHub CLI exited before device code")
	case <-ctx.Done():
		cancel()
		<-session.done
		table.mu.Lock()
		delete(table.sessions, session.id)
		table.mu.Unlock()
		return privproto.GitHubAuthResult{}, ctx.Err()
	}
}

func (s *Server) pollGitHubAuth(args privproto.GitHubAuthArgs) (privproto.GitHubAuthResult, error) {
	table := s.github
	table.mu.Lock()
	session := table.sessions[args.SessionID]
	if session == nil || session.username != args.Username {
		table.mu.Unlock()
		return privproto.GitHubAuthResult{}, reject("GitHub login session not found")
	}
	select {
	case <-session.done:
		delete(table.sessions, session.id)
		table.mu.Unlock()
		return privproto.GitHubAuthResult{
			Done: true, Authenticated: session.err == nil,
		}, nil
	default:
		table.mu.Unlock()
		return privproto.GitHubAuthResult{}, nil
	}
}

func (s *Server) cancelGitHubAuth(args privproto.GitHubAuthArgs) (privproto.GitHubAuthResult, error) {
	table := s.github
	table.mu.Lock()
	session := table.sessions[args.SessionID]
	if session == nil || session.username != args.Username {
		table.mu.Unlock()
		return privproto.GitHubAuthResult{}, nil
	}
	select {
	case <-session.done:
		delete(table.sessions, session.id)
		table.mu.Unlock()
		return privproto.GitHubAuthResult{Done: true, Authenticated: session.err == nil}, nil
	default:
		session.cancel()
		table.mu.Unlock()
		<-session.done
		table.mu.Lock()
		delete(table.sessions, session.id)
		table.mu.Unlock()
		return privproto.GitHubAuthResult{Done: true}, nil
	}
}

func (s *Server) statusGitHubAuth(
	ctx context.Context,
	spec githubCommand,
) (privproto.GitHubAuthResult, error) {
	accounts, err := s.githubAccounts(ctx, spec)
	if err != nil {
		return privproto.GitHubAuthResult{}, err
	}
	return privproto.GitHubAuthResult{Authenticated: len(accounts) > 0}, nil
}

func (s *Server) githubAccounts(
	ctx context.Context,
	spec githubCommand,
) ([]string, error) {
	spec.args = []string{"auth", "status", "--hostname", "github.com", "--json", "hosts"}
	output, err := s.runGitHubAuth(ctx, spec)
	if err != nil {
		return nil, errors.New("could not check GitHub authentication")
	}
	var status struct {
		Hosts map[string][]struct {
			Login string `json:"login"`
		} `json:"hosts"`
	}
	if err := json.Unmarshal(output, &status); err != nil {
		return nil, errors.New("could not read GitHub authentication status")
	}
	accounts := make([]string, 0, len(status.Hosts["github.com"]))
	for _, account := range status.Hosts["github.com"] {
		if account.Login != "" {
			accounts = append(accounts, account.Login)
		}
	}
	return accounts, nil
}

func (s *Server) logoutGitHubAuth(
	ctx context.Context,
	spec githubCommand,
) (privproto.GitHubAuthResult, error) {
	accounts, err := s.githubAccounts(ctx, spec)
	if err != nil {
		return privproto.GitHubAuthResult{}, err
	}
	for _, account := range accounts {
		spec.args = []string{
			"auth", "logout", "--hostname", "github.com", "--user", account,
		}
		if _, err := s.runGitHubAuth(ctx, spec); err != nil {
			return privproto.GitHubAuthResult{}, errors.New("could not clear GitHub CLI authentication")
		}
	}
	return privproto.GitHubAuthResult{}, nil
}

func (s *Server) runGitHubAuth(ctx context.Context, spec githubCommand) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	output := &githubAuthOutput{
		prompt: make(chan struct{}), cancel: cancel,
	}
	command := s.github.makeCommand(ctx, spec)
	command.Stdout, command.Stderr = output, output
	if err := command.Run(); err != nil {
		return nil, fmt.Errorf("run GitHub CLI auth command: %w", err)
	}
	output.mu.Lock()
	defer output.mu.Unlock()
	return append([]byte(nil), output.data...), nil
}
