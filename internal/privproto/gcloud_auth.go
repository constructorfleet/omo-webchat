package privproto

import (
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
)

type GCloudAuthAction string

const (
	GCloudAuthLogin  GCloudAuthAction = "login"
	GCloudAuthResume GCloudAuthAction = "resume"
	GCloudAuthCancel GCloudAuthAction = "cancel"
	GCloudAuthRevoke GCloudAuthAction = "revoke"
)

type GCloudLoginMethod string

const (
	GCloudLoginOAuth     GCloudLoginMethod = "oauth"
	GCloudLoginWorkforce GCloudLoginMethod = "workforce"
)

type GCloudAuthArgs struct {
	Username  string            `json:"username"`
	Action    GCloudAuthAction  `json:"action"`
	Method    GCloudLoginMethod `json:"method,omitempty"`
	SessionID string            `json:"sessionId,omitempty"`
	Code      string            `json:"code,omitempty"`
	Account   string            `json:"account,omitempty"`
}

type GCloudAuthResult struct {
	SessionID string `json:"sessionId,omitempty"`
	URL       string `json:"url,omitempty"`
	Account   string `json:"account,omitempty"`
}

func (args *GCloudAuthArgs) UnmarshalJSON(data []byte) error {
	type wire GCloudAuthArgs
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
	case GCloudAuthLogin:
		allowed["method"] = true
	case GCloudAuthResume:
		allowed["sessionId"], allowed["code"] = true, true
	case GCloudAuthCancel:
		allowed["sessionId"] = true
	case GCloudAuthRevoke:
		allowed["account"] = true
	default:
		return errors.New("invalid gcloud action")
	}
	for field, raw := range fields {
		if !allowed[field] || string(raw) == "null" {
			return fmt.Errorf("invalid gcloud field %q", field)
		}
	}
	*args = GCloudAuthArgs(value)
	return nil
}

var gcloudCodePattern = regexp.MustCompile(`^[!-~]+$`)
var gcloudAccountPattern = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.@:/+%=-]*$`)

func ValidateGCloudAccount(account string) error {
	if len(account) > 1024 || !gcloudAccountPattern.MatchString(account) {
		return errors.New("invalid gcloud account")
	}
	return nil
}

func (args GCloudAuthArgs) Validate() error {
	if err := validateUsername(args.Username); err != nil {
		return err
	}
	switch args.Action {
	case GCloudAuthLogin:
		if args.SessionID != "" || args.Code != "" || args.Account != "" {
			return errors.New("login owns only method")
		}
		if args.Method != GCloudLoginOAuth && args.Method != GCloudLoginWorkforce {
			return errors.New("invalid gcloud login method")
		}
	case GCloudAuthResume:
		if args.Method != "" || args.Account != "" ||
			!engineIDPattern.MatchString(args.SessionID) ||
			len(args.Code) > 2048 || !gcloudCodePattern.MatchString(args.Code) {
			return errors.New("invalid gcloud resume fields")
		}
	case GCloudAuthCancel:
		if args.Method != "" || args.Code != "" || args.Account != "" ||
			!engineIDPattern.MatchString(args.SessionID) {
			return errors.New("invalid gcloud cancel fields")
		}
	case GCloudAuthRevoke:
		if args.Method != "" || args.SessionID != "" || args.Code != "" {
			return errors.New("revoke owns only account")
		}
		return ValidateGCloudAccount(args.Account)
	default:
		return errors.New("invalid gcloud action")
	}
	return nil
}
