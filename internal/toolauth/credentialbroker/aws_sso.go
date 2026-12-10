package credentialbroker

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/atomicfile"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
)

type AWSProcessCredentials struct {
	Version         int       `json:"Version"`
	AccessKeyID     string    `json:"AccessKeyId"`
	SecretAccessKey string    `json:"SecretAccessKey"`
	SessionToken    string    `json:"SessionToken"`
	Expiration      time.Time `json:"Expiration"`
}

func AWSSSO(
	ctx context.Context,
	statePath string,
	client *awssso.Client,
	now func() time.Time,
) (AWSProcessCredentials, error) {
	if now == nil {
		now = time.Now
	}
	raw, err := os.ReadFile(statePath)
	if err != nil {
		return AWSProcessCredentials{}, fmt.Errorf("read AWS SSO state: %w", err)
	}
	var state awssso.State
	if err := json.Unmarshal(raw, &state); err != nil {
		return AWSProcessCredentials{}, fmt.Errorf("decode AWS SSO state: %w", err)
	}
	current := now()
	if !current.Add(time.Minute).Before(state.AccessTokenExpiresAt) {
		if state.RefreshToken == "" || current.Unix() >= state.ClientSecretExpiresAt {
			return AWSProcessCredentials{}, fmt.Errorf("AWS SSO login expired")
		}
		token, err := client.RefreshToken(ctx, state)
		if err != nil {
			return AWSProcessCredentials{}, fmt.Errorf("refresh AWS SSO token: %w", err)
		}
		if token.AccessToken == "" || token.ExpiresIn <= 0 {
			return AWSProcessCredentials{}, fmt.Errorf("refresh AWS SSO token: invalid response")
		}
		state.AccessToken = token.AccessToken
		if token.RefreshToken != "" {
			state.RefreshToken = token.RefreshToken
		}
		state.AccessTokenExpiresAt = current.Add(time.Duration(token.ExpiresIn) * time.Second)
		if err := atomicfile.WriteJSON(statePath, state, 0o600); err != nil {
			return AWSProcessCredentials{}, fmt.Errorf("persist AWS SSO token: %w", err)
		}
	}
	credentials, err := client.RoleCredentials(ctx, state)
	if err != nil {
		return AWSProcessCredentials{}, fmt.Errorf("get AWS SSO role credentials: %w", err)
	}
	if credentials.AccessKeyID == "" || credentials.SecretAccessKey == "" ||
		credentials.SessionToken == "" || credentials.Expiration <= 0 {
		return AWSProcessCredentials{}, fmt.Errorf("get AWS SSO role credentials: invalid response")
	}
	return AWSProcessCredentials{
		Version: 1, AccessKeyID: credentials.AccessKeyID,
		SecretAccessKey: credentials.SecretAccessKey, SessionToken: credentials.SessionToken,
		Expiration: time.UnixMilli(credentials.Expiration).UTC(),
	}, nil
}
