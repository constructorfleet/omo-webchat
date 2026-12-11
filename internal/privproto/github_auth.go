package privproto

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
)

type GitHubAuthAction string

const (
	GitHubAuthLogin  GitHubAuthAction = "login"
	GitHubAuthPoll   GitHubAuthAction = "poll"
	GitHubAuthCancel GitHubAuthAction = "cancel"
	GitHubAuthStatus GitHubAuthAction = "status"
	GitHubAuthLogout GitHubAuthAction = "logout"
)

type GitHubAuthArgs struct {
	Username  string           `json:"username"`
	Action    GitHubAuthAction `json:"action"`
	SessionID string           `json:"sessionId,omitempty"`
}

type GitHubAuthResult struct {
	SessionID     string `json:"sessionId,omitempty"`
	URL           string `json:"url,omitempty"`
	UserCode      string `json:"userCode,omitempty"`
	Done          bool   `json:"done,omitempty"`
	Authenticated bool   `json:"authenticated,omitempty"`
}

func (args *GitHubAuthArgs) UnmarshalJSON(data []byte) error {
	type wire GitHubAuthArgs
	var value wire
	if err := decodeStrict(data, &value); err != nil {
		return err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(data, &fields); err != nil {
		return err
	}
	allowed := map[string]bool{"username": true, "action": true}
	switch value.Action {
	case GitHubAuthLogin, GitHubAuthStatus, GitHubAuthLogout:
	case GitHubAuthPoll, GitHubAuthCancel:
		allowed["sessionId"] = true
	default:
		return errors.New("invalid GitHub auth action")
	}
	for field, raw := range fields {
		if !allowed[field] || string(raw) == "null" {
			return fmt.Errorf("invalid GitHub auth field %q", field)
		}
	}
	*args = GitHubAuthArgs(value)
	return nil
}

var githubSessionPattern = regexp.MustCompile(`^[a-f0-9]{32}$`)

func (args GitHubAuthArgs) Validate() error {
	if err := validateUsername(args.Username); err != nil {
		return err
	}
	switch args.Action {
	case GitHubAuthLogin, GitHubAuthStatus, GitHubAuthLogout:
		if args.SessionID != "" {
			return errors.New("action does not accept a session")
		}
	case GitHubAuthPoll, GitHubAuthCancel:
		if !githubSessionPattern.MatchString(args.SessionID) {
			return errors.New("invalid GitHub auth session")
		}
	default:
		return errors.New("invalid GitHub auth action")
	}
	return nil
}
