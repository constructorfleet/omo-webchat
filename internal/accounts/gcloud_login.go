package accounts

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"regexp"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

type GCloudLoginMethod string

const (
	GCloudLoginOAuth     GCloudLoginMethod = "oauth"
	GCloudLoginWorkforce GCloudLoginMethod = "workforce"
)

var gcloudWorkforceIDPattern = regexp.MustCompile(`^[a-z0-9-]{4,63}$`)

type GCloudLoginInput struct {
	Method        GCloudLoginMethod
	Project       string
	WorkforcePool string
	Provider      string
}

type GCloudLoginResumeInput struct {
	Method    GCloudLoginMethod
	Project   string
	SessionID string
	Code      string
}

type GCloudLoginSession struct {
	SessionID string
	URL       string
}

type gcloudWorkforceConfig struct {
	UniverseDomain         string `json:"universe_domain"`
	UniverseCloudWebDomain string `json:"universe_cloud_web_domain"`
	Type                   string `json:"type"`
	Audience               string `json:"audience"`
	AuthURL                string `json:"auth_url"`
	TokenURL               string `json:"token_url"`
	TokenInfoURL           string `json:"token_info_url"`
}

func (m *Manager) BeginGCloudLogin(
	ctx context.Context,
	userID string,
	input GCloudLoginInput,
) (GCloudLoginSession, error) {
	if err := validateGCloudLoginInput(input); err != nil {
		return GCloudLoginSession{}, err
	}
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return GCloudLoginSession{}, err
	}
	var config []byte
	if input.Method == GCloudLoginWorkforce {
		config, err = json.MarshalIndent(gcloudWorkforceConfig{
			UniverseDomain: "googleapis.com", UniverseCloudWebDomain: "cloud.google",
			Type: "external_account_authorized_user_login_config",
			Audience: "//iam.googleapis.com/locations/global/workforcePools/" +
				input.WorkforcePool + "/providers/" + input.Provider,
			AuthURL:      "https://auth.cloud.google/authorize",
			TokenURL:     "https://sts.googleapis.com/v1/oauthtoken",
			TokenInfoURL: "https://sts.googleapis.com/v1/introspect",
		}, "", "  ")
		if err != nil {
			return GCloudLoginSession{}, fmt.Errorf("encode gcloud workforce config: %w", err)
		}
		if err := m.writeGCloudLoginConfig(ctx, userID, config); err != nil {
			return GCloudLoginSession{}, err
		}
	}
	method := privproto.GCloudLoginOAuth
	if input.Method == GCloudLoginWorkforce {
		method = privproto.GCloudLoginWorkforce
	}
	result, err := m.supervisor.GCloudAuthAs(ctx, privproto.GCloudAuthArgs{
		Username: account.Username, Action: privproto.GCloudAuthLogin, Method: method,
	})
	if err != nil {
		return GCloudLoginSession{}, errors.Join(
			ErrToolAuthExternal, fmt.Errorf("start gcloud login: %w", err),
		)
	}
	if !validGCloudLoginURL(result.URL) {
		_, _ = m.supervisor.GCloudAuthAs(ctx, privproto.GCloudAuthArgs{
			Username: account.Username, Action: privproto.GCloudAuthCancel,
			SessionID: result.SessionID,
		})
		return GCloudLoginSession{}, ErrToolAuthExternal
	}
	return GCloudLoginSession{SessionID: result.SessionID, URL: result.URL}, nil
}

func (m *Manager) ResumeGCloudLogin(
	ctx context.Context,
	userID string,
	input GCloudLoginResumeInput,
) (GCloudAuth, error) {
	if !validGCloudLoginMethod(input.Method) || !gcloudProjectPattern.MatchString(input.Project) ||
		!validGCloudLoginCode(input.Code) {
		return GCloudAuth{}, ErrToolAuthInvalid
	}
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return GCloudAuth{}, err
	}
	resumeCtx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	result, err := m.supervisor.GCloudAuthAs(resumeCtx, privproto.GCloudAuthArgs{
		Username: account.Username, Action: privproto.GCloudAuthResume,
		SessionID: input.SessionID, Code: input.Code,
	})
	if err != nil {
		return GCloudAuth{}, errors.Join(
			ErrToolAuthExternal, fmt.Errorf("complete gcloud login: %w", err),
		)
	}
	if err := m.writeGCloudAuth(ctx, userID, gcloudAuthFiles{
		method: string(input.Method), identity: result.Account, project: input.Project,
		keepLoginConfig: input.Method == GCloudLoginWorkforce,
	}); err != nil {
		return GCloudAuth{}, err
	}
	return m.GCloudAuthStatus(ctx, userID)
}

func (m *Manager) CancelGCloudLogin(
	ctx context.Context,
	userID string,
	sessionID string,
) error {
	account, err := m.provisionedAccount(userID)
	if err != nil {
		return err
	}
	if _, err := m.supervisor.GCloudAuthAs(ctx, privproto.GCloudAuthArgs{
		Username: account.Username, Action: privproto.GCloudAuthCancel,
		SessionID: sessionID,
	}); err != nil {
		return errors.Join(ErrToolAuthExternal, fmt.Errorf("cancel gcloud login: %w", err))
	}
	return nil
}

func (m *Manager) writeGCloudLoginConfig(
	ctx context.Context,
	userID string,
	config []byte,
) error {
	m.toolAuthMu.Lock()
	defer m.toolAuthMu.Unlock()
	directory, err := m.toolAuthDirectory(ctx, userID, true)
	if err != nil {
		return err
	}
	if err := m.supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
		Username:      directory.account.Username,
		Path:          filepath.Join(directory.path, gcloudLoginConfigFile),
		ContentBase64: base64.StdEncoding.EncodeToString(append(config, '\n')),
		Mode:          0o600,
	}); err != nil {
		return fmt.Errorf("write gcloud workforce login config: %w", err)
	}
	return nil
}

func validateGCloudLoginInput(input GCloudLoginInput) error {
	if !validGCloudLoginMethod(input.Method) || !gcloudProjectPattern.MatchString(input.Project) {
		return ErrToolAuthInvalid
	}
	switch input.Method {
	case GCloudLoginOAuth:
		if input.WorkforcePool != "" || input.Provider != "" {
			return ErrToolAuthInvalid
		}
	case GCloudLoginWorkforce:
		if !gcloudWorkforceIDPattern.MatchString(input.WorkforcePool) ||
			!gcloudWorkforceIDPattern.MatchString(input.Provider) {
			return ErrToolAuthInvalid
		}
	}
	return nil
}

func validGCloudLoginMethod(method GCloudLoginMethod) bool {
	return method == GCloudLoginOAuth || method == GCloudLoginWorkforce
}

func validGCloudLoginURL(raw string) bool {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.User != nil {
		return false
	}
	return parsed.Hostname() == "accounts.google.com" || parsed.Hostname() == "auth.cloud.google"
}

func validGCloudLoginCode(code string) bool {
	if code == "" || len(code) > 2048 {
		return false
	}
	for _, character := range []byte(code) {
		if character < '!' || character > '~' {
			return false
		}
	}
	return true
}
