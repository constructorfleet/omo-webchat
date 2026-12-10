package gitea

import (
	"context"
	"encoding/base64"
	"strings"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

type Controller interface {
	ListGiteaAuth(context.Context, string) ([]accounts.GiteaAuthAccount, error)
	SetGiteaSSHAuth(context.Context, string, string, string) ([]accounts.GiteaAuthAccount, error)
	DeleteGiteaAuth(context.Context, string, string, string) ([]accounts.GiteaAuthAccount, error)
}

type Adapter struct {
	controller Controller
}

func New(controller Controller) *Adapter {
	return &Adapter{controller: controller}
}

func (adapter *Adapter) Descriptor() toolauth.ToolDescriptor {
	return toolauth.ToolDescriptor{
		ID: "gitea", Binary: "/usr/local/bin/gt", Available: true,
		Methods: []toolauth.MethodDescriptor{{
			ID: "ssh", Interaction: toolauth.InteractionOneShot, Multi: true,
			Fields: []toolauth.FieldSpec{
				{Name: "host", Kind: toolauth.FieldURL, Required: true, MaxBytes: 2048},
				{Name: "sshKey", Kind: toolauth.FieldSSHKey, Required: true, MaxBytes: 128},
			},
		}},
	}
}

func (adapter *Adapter) Status(ctx context.Context, subject toolauth.Subject) (toolauth.State, error) {
	values, err := adapter.controller.ListGiteaAuth(ctx, subject.UserID)
	if err != nil {
		return toolauth.State{}, err
	}
	return stateFromAccounts(values), nil
}

func (adapter *Adapter) Submit(
	ctx context.Context,
	subject toolauth.Subject,
	method toolauth.MethodID,
	fields toolauth.Fields,
) (toolauth.State, error) {
	if method != "ssh" {
		return toolauth.State{}, toolauth.ErrUnsupported
	}
	values, err := adapter.controller.SetGiteaSSHAuth(
		ctx, subject.UserID, fields["host"].Reveal(), fields["sshKey"].Reveal(),
	)
	if err != nil {
		return toolauth.State{}, err
	}
	return stateFromAccounts(values), nil
}

func (adapter *Adapter) Remove(
	ctx context.Context,
	subject toolauth.Subject,
	identityKey string,
) (toolauth.State, error) {
	host, user, ok := decodeIdentityKey(identityKey)
	if !ok {
		return toolauth.State{}, toolauth.ErrNotFound
	}
	values, err := adapter.controller.DeleteGiteaAuth(ctx, subject.UserID, host, user)
	if err != nil {
		return toolauth.State{}, err
	}
	return stateFromAccounts(values), nil
}

func stateFromAccounts(values []accounts.GiteaAuthAccount) toolauth.State {
	state := toolauth.State{Tool: "gitea", Identities: make([]toolauth.Identity, 0, len(values))}
	for _, value := range values {
		state.Identities = append(state.Identities, toolauth.Identity{
			Key: encodeIdentityKey(value.Host, value.User), Method: "ssh",
			Attributes: map[string]string{
				"host": value.Host, "user": value.User, "method": value.Method,
			},
		})
	}
	return state
}

func encodeIdentityKey(host, user string) string {
	return base64.RawURLEncoding.EncodeToString([]byte(host + "\x00" + user))
}

func decodeIdentityKey(key string) (string, string, bool) {
	decoded, err := base64.RawURLEncoding.DecodeString(key)
	if err != nil {
		return "", "", false
	}
	host, user, ok := strings.Cut(string(decoded), "\x00")
	return host, user, ok && host != "" && user != ""
}
