package awssso

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const DeviceGrant = "urn:ietf:params:oauth:grant-type:device_code"
const RefreshGrant = "refresh_token"

type State struct {
	Version               int       `json:"version"`
	Profile               string    `json:"profile"`
	StartURL              string    `json:"startUrl"`
	SSORegion             string    `json:"ssoRegion"`
	AccountID             string    `json:"accountId"`
	RoleName              string    `json:"roleName"`
	Region                string    `json:"region"`
	ClientID              string    `json:"clientId"`
	ClientSecret          string    `json:"clientSecret"`
	ClientSecretExpiresAt int64     `json:"clientSecretExpiresAt"`
	AccessToken           string    `json:"accessToken"`
	RefreshToken          string    `json:"refreshToken,omitempty"`
	AccessTokenExpiresAt  time.Time `json:"accessTokenExpiresAt"`
}

type Registration struct {
	ClientID              string `json:"clientId"`
	ClientSecret          string `json:"clientSecret"`
	ClientSecretExpiresAt int64  `json:"clientSecretExpiresAt"`
}

type DeviceAuthorization struct {
	DeviceCode              string `json:"deviceCode"`
	UserCode                string `json:"userCode"`
	VerificationURI         string `json:"verificationUri"`
	VerificationURIComplete string `json:"verificationUriComplete"`
	ExpiresIn               int    `json:"expiresIn"`
	Interval                int    `json:"interval"`
}

type Token struct {
	AccessToken  string `json:"accessToken"`
	RefreshToken string `json:"refreshToken"`
	ExpiresIn    int    `json:"expiresIn"`
}

type RoleCredentials struct {
	AccessKeyID     string `json:"accessKeyId"`
	SecretAccessKey string `json:"secretAccessKey"`
	SessionToken    string `json:"sessionToken"`
	Expiration      int64  `json:"expiration"`
}

type APIError struct {
	Code string
}

func (err *APIError) Error() string { return "AWS SSO: " + err.Code }

type Client struct {
	HTTP           *http.Client
	OIDCEndpoint   func(string) string
	PortalEndpoint func(string) string
}

func NewClient(httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 15 * time.Second}
	}
	return &Client{
		HTTP: httpClient,
		OIDCEndpoint: func(region string) string {
			return "https://oidc." + region + "." + awsDomain(region)
		},
		PortalEndpoint: func(region string) string {
			return "https://portal.sso." + region + "." + awsDomain(region)
		},
	}
}

func (client *Client) Register(ctx context.Context, region string) (Registration, error) {
	var result Registration
	err := client.post(ctx, client.OIDCEndpoint(region)+"/client/register", map[string]any{
		"clientName": "omo-webchat", "clientType": "public",
		"scopes": []string{"sso:account:access"},
	}, &result)
	return result, err
}

func (client *Client) StartDevice(
	ctx context.Context,
	state State,
) (DeviceAuthorization, error) {
	var result DeviceAuthorization
	err := client.post(ctx, client.OIDCEndpoint(state.SSORegion)+"/device_authorization", map[string]any{
		"clientId": state.ClientID, "clientSecret": state.ClientSecret, "startUrl": state.StartURL,
	}, &result)
	return result, err
}

func (client *Client) DeviceToken(
	ctx context.Context,
	state State,
	deviceCode string,
) (Token, error) {
	return client.token(ctx, state, map[string]any{
		"clientId": state.ClientID, "clientSecret": state.ClientSecret,
		"deviceCode": deviceCode, "grantType": DeviceGrant,
	})
}

func (client *Client) RefreshToken(ctx context.Context, state State) (Token, error) {
	return client.token(ctx, state, map[string]any{
		"clientId": state.ClientID, "clientSecret": state.ClientSecret,
		"refreshToken": state.RefreshToken, "grantType": RefreshGrant,
	})
}

func (client *Client) RoleCredentials(
	ctx context.Context,
	state State,
) (RoleCredentials, error) {
	var response struct {
		RoleCredentials RoleCredentials `json:"roleCredentials"`
	}
	query := url.Values{
		"account_id": {state.AccountID},
		"role_name":  {state.RoleName},
	}
	endpoint := client.PortalEndpoint(state.SSORegion) + "/federation/credentials?" + query.Encode()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return RoleCredentials{}, fmt.Errorf("create AWS SSO role request: %w", err)
	}
	request.Header.Set("x-amz-sso_bearer_token", state.AccessToken)
	if err := client.do(request, &response); err != nil {
		return RoleCredentials{}, err
	}
	return response.RoleCredentials, nil
}

func (client *Client) token(
	ctx context.Context,
	state State,
	body map[string]any,
) (Token, error) {
	var result Token
	err := client.post(ctx, client.OIDCEndpoint(state.SSORegion)+"/token", body, &result)
	return result, err
}

func (client *Client) post(
	ctx context.Context,
	endpoint string,
	body map[string]any,
	target any,
) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return fmt.Errorf("encode AWS SSO request: %w", err)
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(raw))
	if err != nil {
		return fmt.Errorf("create AWS SSO request: %w", err)
	}
	request.Header.Set("Content-Type", "application/json")
	return client.do(request, target)
}

func (client *Client) do(request *http.Request, target any) error {
	response, err := client.HTTP.Do(request)
	if err != nil {
		return fmt.Errorf("AWS SSO request: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		var body struct {
			Error string `json:"error"`
			Code  string `json:"code"`
		}
		_ = json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&body)
		code := body.Error
		if code == "" {
			code = body.Code
		}
		if code == "" {
			code = response.Status
		}
		return &APIError{Code: normalizeErrorCode(code)}
	}
	if err := json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(target); err != nil {
		return fmt.Errorf("decode AWS SSO response: %w", err)
	}
	return nil
}

func normalizeErrorCode(code string) string {
	code = strings.TrimSuffix(code, "Exception")
	var result strings.Builder
	for index, character := range code {
		if index > 0 && character >= 'A' && character <= 'Z' {
			result.WriteByte('_')
		}
		result.WriteRune(character)
	}
	return strings.ToLower(result.String())
}

func awsDomain(region string) string {
	if strings.HasPrefix(region, "cn-") {
		return "amazonaws.com.cn"
	}
	return "amazonaws.com"
}
