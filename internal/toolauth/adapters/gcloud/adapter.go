package gcloud

import (
	"context"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

type Controller interface {
	GCloudAuthStatus(context.Context, string) (accounts.GCloudAuth, error)
	SetGCloudServiceAccountAuth(context.Context, string, accounts.GCloudServiceAccountInput) error
	BeginGCloudLogin(context.Context, string, accounts.GCloudLoginInput) (accounts.GCloudLoginSession, error)
	ResumeGCloudLogin(context.Context, string, accounts.GCloudLoginResumeInput) (accounts.GCloudAuth, error)
	CancelGCloudLogin(context.Context, string, string) error
	DeleteGCloudAuth(context.Context, string) error
}

type Adapter struct {
	controller Controller
	available  bool
	now        func() time.Time
}

func New(controller Controller, available bool) *Adapter {
	return &Adapter{controller: controller, available: available, now: time.Now}
}

func (adapter *Adapter) Descriptor() toolauth.ToolDescriptor {
	return toolauth.ToolDescriptor{
		ID: "gcloud", Binary: "/usr/local/bin/gcloud", Available: adapter.available,
		Methods: []toolauth.MethodDescriptor{
			{
				ID: "service-account", Interaction: toolauth.InteractionOneShot,
				Fields: []toolauth.FieldSpec{
					{
						Name: "project", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Pattern: `^[a-z][a-z0-9-]{4,28}[a-z0-9]$`,
					},
					{
						Name: "credentialJson", Kind: toolauth.FieldSecretMultiline,
						Required: true, MaxBytes: 64 << 10,
					},
				},
			},
			{
				ID: "oauth", Interaction: toolauth.InteractionInteractive,
				Fields: []toolauth.FieldSpec{{
					Name: "project", Kind: toolauth.FieldText, Required: true,
					MaxBytes: 64, Pattern: `^[a-z][a-z0-9-]{4,28}[a-z0-9]$`,
				}},
			},
			{
				ID: "workforce", Interaction: toolauth.InteractionInteractive,
				Fields: []toolauth.FieldSpec{
					{
						Name: "project", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Pattern: `^[a-z][a-z0-9-]{4,28}[a-z0-9]$`,
					},
					{
						Name: "workforcePool", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Pattern: `^[a-z0-9-]{4,63}$`,
					},
					{
						Name: "provider", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Pattern: `^[a-z0-9-]{4,63}$`,
					},
				},
			},
		},
	}
}

func (adapter *Adapter) Status(ctx context.Context, subject toolauth.Subject) (toolauth.State, error) {
	status, err := adapter.controller.GCloudAuthStatus(ctx, subject.UserID)
	if err != nil {
		return toolauth.State{}, err
	}
	state := toolauth.State{Tool: "gcloud", Identities: []toolauth.Identity{}}
	if status.Configured {
		state.Identities = append(state.Identities, toolauth.Identity{
			Key: status.Identity, Method: toolauth.MethodID(status.Method),
			Attributes: map[string]string{
				"identity": status.Identity, "project": status.Project,
			},
		})
	}
	return state, nil
}

func (adapter *Adapter) Begin(
	ctx context.Context,
	subject toolauth.Subject,
	method toolauth.MethodID,
	fields toolauth.Fields,
) (toolauth.Flow, error) {
	input := accounts.GCloudLoginInput{
		Method:  accounts.GCloudLoginMethod(method),
		Project: fields["project"].Reveal(),
	}
	if method == "workforce" {
		input.WorkforcePool = fields["workforcePool"].Reveal()
		input.Provider = fields["provider"].Reveal()
	} else if method != "oauth" {
		return nil, toolauth.ErrUnsupported
	}
	session, err := adapter.controller.BeginGCloudLogin(ctx, subject.UserID, input)
	if err != nil {
		return nil, err
	}
	return newLoginFlow(adapter, subject.UserID, input, session), nil
}

func (adapter *Adapter) Submit(
	ctx context.Context,
	subject toolauth.Subject,
	method toolauth.MethodID,
	fields toolauth.Fields,
) (toolauth.State, error) {
	if method != "service-account" {
		return toolauth.State{}, toolauth.ErrUnsupported
	}
	if err := adapter.controller.SetGCloudServiceAccountAuth(
		ctx, subject.UserID, accounts.GCloudServiceAccountInput{
			Project:        fields["project"].Reveal(),
			CredentialJSON: fields["credentialJson"].Reveal(),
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
	status, err := adapter.controller.GCloudAuthStatus(ctx, subject.UserID)
	if err != nil {
		return toolauth.State{}, err
	}
	if !status.Configured || status.Identity != identityKey {
		return toolauth.State{}, toolauth.ErrNotFound
	}
	if err := adapter.controller.DeleteGCloudAuth(ctx, subject.UserID); err != nil {
		return toolauth.State{}, err
	}
	return adapter.Status(ctx, subject)
}
