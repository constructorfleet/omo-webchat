package aws

import (
	"context"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

type Controller interface {
	AWSAuthStatus(context.Context, string) (accounts.AWSAuth, error)
	SetAWSAPIAuth(context.Context, string, accounts.AWSAPIAuthInput) error
	DeleteAWSAuth(context.Context, string) error
}

type Adapter struct {
	controller Controller
	available  bool
}

func New(controller Controller, available bool) *Adapter {
	return &Adapter{controller: controller, available: available}
}

func (adapter *Adapter) Descriptor() toolauth.ToolDescriptor {
	return toolauth.ToolDescriptor{
		ID: "aws", Binary: "/usr/local/bin/aws", Available: adapter.available,
		Methods: []toolauth.MethodDescriptor{{
			ID: "api-credentials", Interaction: toolauth.InteractionOneShot,
			Fields: []toolauth.FieldSpec{
				{
					Name: "profile", Kind: toolauth.FieldText, Required: true,
					MaxBytes: 64, Default: "default", Pattern: `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`,
				},
				{Name: "accessKeyId", Kind: toolauth.FieldSecret, Required: true, MaxBytes: 4 << 10},
				{Name: "secretAccessKey", Kind: toolauth.FieldSecret, Required: true, MaxBytes: 4 << 10},
				{Name: "sessionToken", Kind: toolauth.FieldSecret, MaxBytes: 16 << 10},
				{
					Name: "region", Kind: toolauth.FieldText, Required: true,
					MaxBytes: 64, Pattern: `^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$`,
				},
			},
		}},
	}
}

func (adapter *Adapter) Status(ctx context.Context, subject toolauth.Subject) (toolauth.State, error) {
	status, err := adapter.controller.AWSAuthStatus(ctx, subject.UserID)
	if err != nil {
		return toolauth.State{}, err
	}
	state := toolauth.State{Tool: "aws", Identities: []toolauth.Identity{}}
	if status.Configured {
		state.Identities = append(state.Identities, toolauth.Identity{
			Key: status.Profile, Method: toolauth.MethodID(status.Method),
			Attributes: map[string]string{"profile": status.Profile, "region": status.Region},
		})
	}
	return state, nil
}

func (adapter *Adapter) Submit(
	ctx context.Context,
	subject toolauth.Subject,
	method toolauth.MethodID,
	fields toolauth.Fields,
) (toolauth.State, error) {
	if method != "api-credentials" {
		return toolauth.State{}, toolauth.ErrUnsupported
	}
	if err := adapter.controller.SetAWSAPIAuth(
		ctx, subject.UserID, accounts.AWSAPIAuthInput{
			Profile: fields["profile"].Reveal(), AccessKeyID: fields["accessKeyId"].Reveal(),
			SecretAccessKey: fields["secretAccessKey"].Reveal(),
			SessionToken:    fields["sessionToken"].Reveal(), Region: fields["region"].Reveal(),
		},
	); err != nil {
		return toolauth.State{}, err
	}
	return adapter.Status(ctx, subject)
}

func (adapter *Adapter) Remove(
	ctx context.Context,
	subject toolauth.Subject,
	identityKey string,
) (toolauth.State, error) {
	status, err := adapter.controller.AWSAuthStatus(ctx, subject.UserID)
	if err != nil {
		return toolauth.State{}, err
	}
	if !status.Configured || status.Profile != identityKey {
		return toolauth.State{}, toolauth.ErrNotFound
	}
	if err := adapter.controller.DeleteAWSAuth(ctx, subject.UserID); err != nil {
		return toolauth.State{}, err
	}
	return adapter.Status(ctx, subject)
}
