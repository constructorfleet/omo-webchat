package accounts

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"regexp"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

type GitHubLoginSession struct {
	SessionID string
	URL       string
	UserCode  string
}

type GitHubLoginState struct {
	Done          bool
	Authenticated bool
}

var githubUserCodePattern = regexp.MustCompile(`^[A-Z0-9]{4}-[A-Z0-9]{4}$`)

func (m *Manager) BeginGitHubLogin(
	ctx context.Context,
	userID string,
) (GitHubLoginSession, error) {
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return GitHubLoginSession{}, err
	}
	result, err := m.supervisor.GitHubAuthAs(ctx, privproto.GitHubAuthArgs{
		Username: account.Username, Action: privproto.GitHubAuthLogin,
	})
	if err != nil {
		return GitHubLoginSession{}, errors.Join(
			ErrToolAuthExternal, fmt.Errorf("start GitHub device login: %w", err),
		)
	}
	if len(result.SessionID) != 32 || !validGitHubDeviceURL(result.URL, result.UserCode) {
		_, _ = m.supervisor.GitHubAuthAs(ctx, privproto.GitHubAuthArgs{
			Username: account.Username, Action: privproto.GitHubAuthCancel,
			SessionID: result.SessionID,
		})
		return GitHubLoginSession{}, ErrToolAuthExternal
	}
	return GitHubLoginSession{
		SessionID: result.SessionID, URL: result.URL, UserCode: result.UserCode,
	}, nil
}

func (m *Manager) PollGitHubLogin(
	ctx context.Context,
	userID string,
	sessionID string,
) (GitHubLoginState, error) {
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return GitHubLoginState{}, err
	}
	pollCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	result, err := m.supervisor.GitHubAuthAs(pollCtx, privproto.GitHubAuthArgs{
		Username: account.Username, Action: privproto.GitHubAuthPoll, SessionID: sessionID,
	})
	if err != nil {
		return GitHubLoginState{}, errors.Join(
			ErrToolAuthExternal, fmt.Errorf("poll GitHub device login: %w", err),
		)
	}
	if result.Done && result.Authenticated {
		m.toolAuthMu.Lock()
		defer m.toolAuthMu.Unlock()
		directory, err := m.toolAuthDirectory(ctx, userID, false)
		if err != nil {
			return GitHubLoginState{}, err
		}
		if toolAuthEntryExists(directory.entries, toolAuthFileName(ToolAuthGitHub)) {
			if err := m.supervisor.RemoveAs(ctx, privproto.RemoveAsArgs{
				Username: directory.account.Username,
				Path:     filepath.Join(directory.path, toolAuthFileName(ToolAuthGitHub)),
			}); err != nil {
				return GitHubLoginState{}, fmt.Errorf("remove superseded GitHub token: %w", err)
			}
		}
	}
	return GitHubLoginState{Done: result.Done, Authenticated: result.Authenticated}, nil
}

func (m *Manager) CancelGitHubLogin(ctx context.Context, userID, sessionID string) error {
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return err
	}
	if _, err := m.supervisor.GitHubAuthAs(ctx, privproto.GitHubAuthArgs{
		Username: account.Username, Action: privproto.GitHubAuthCancel, SessionID: sessionID,
	}); err != nil {
		return errors.Join(ErrToolAuthExternal, fmt.Errorf("cancel GitHub device login: %w", err))
	}
	return nil
}

func validGitHubDeviceURL(raw, userCode string) bool {
	if !githubUserCodePattern.MatchString(userCode) {
		return false
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.Host != "github.com" ||
		parsed.User != nil || parsed.Path != "/login/device" || parsed.Fragment != "" {
		return false
	}
	query, err := url.ParseQuery(parsed.RawQuery)
	return err == nil && (len(query) == 0 ||
		(len(query) == 1 && len(query["user_code"]) == 1 && query.Get("user_code") == userCode))
}
