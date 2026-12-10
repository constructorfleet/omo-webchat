package glab

import (
	"context"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

type Controller interface {
	GlabAuthStatus(context.Context, string) (accounts.GlabAuth, error)
	SetGlabAuth(context.Context, string, string, string) error
	DeleteGlabAuth(context.Context, string) error
}

type Adapter struct {
	controller Controller
}

func New(controller Controller) *Adapter {
	return &Adapter{controller: controller}
}

func (adapter *Adapter) Descriptor() toolauth.ToolDescriptor {
	return toolauth.ToolDescriptor{
		ID: "glab", Binary: "/usr/local/bin/glab", Available: true,
		Methods: []toolauth.MethodDescriptor{{
			ID: "token", Interaction: toolauth.InteractionOneShot,
			Fields: []toolauth.FieldSpec{
				{
					Name: "host", Kind: toolauth.FieldURL, Required: true,
					MaxBytes: 2048, Default: "https://gitlab.com",
				},
				{Name: "token", Kind: toolauth.FieldSecret, Required: true, MaxBytes: 4 << 10},
			},
		}},
	}
}

func (adapter *Adapter) Status(ctx context.Context, subject toolauth.Subject) (toolauth.State, error) {
	status, err := adapter.controller.GlabAuthStatus(ctx, subject.UserID)
	if err != nil {
		return toolauth.State{}, err
	}
	state := toolauth.State{Tool: "glab", Identities: []toolauth.Identity{}}
	if status.Configured {
		state.Identities = append(state.Identities, toolauth.Identity{
			Key: status.Host, Method: "token",
			Attributes: map[string]string{"host": status.Host},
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
	if method != "token" {
		return toolauth.State{}, toolauth.ErrUnsupported
	}
	if err := adapter.controller.SetGlabAuth(
		ctx, subject.UserID, fields["host"].Reveal(), fields["token"].Reveal(),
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
	status, err := adapter.controller.GlabAuthStatus(ctx, subject.UserID)
	if err != nil {
		return toolauth.State{}, err
	}
	if !status.Configured || status.Host != identityKey {
		return toolauth.State{}, toolauth.ErrNotFound
	}
	if err := adapter.controller.DeleteGlabAuth(ctx, subject.UserID); err != nil {
		return toolauth.State{}, err
	}
	return adapter.Status(ctx, subject)
}
