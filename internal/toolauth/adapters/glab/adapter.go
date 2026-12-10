package glab

import (
	"context"
	"net/http"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

type Controller interface {
	GlabAuthStatus(context.Context, string) (accounts.GlabAuth, error)
	SetGlabAuth(context.Context, string, string, string) error
	SetGlabDeviceAuth(context.Context, string, string, string) error
	DeleteGlabAuth(context.Context, string) error
}

type Adapter struct {
	context    context.Context
	controller Controller
	client     *http.Client
	now        func() time.Time
	after      func(time.Duration) <-chan time.Time
}

func New(ctx context.Context, controller Controller) *Adapter {
	return &Adapter{
		context: ctx, controller: controller,
		client: &http.Client{Timeout: 15 * time.Second},
		now:    time.Now, after: time.After,
	}
}

func (adapter *Adapter) Descriptor() toolauth.ToolDescriptor {
	return toolauth.ToolDescriptor{
		ID: "glab", Binary: "/usr/local/bin/glab", Available: true,
		Methods: []toolauth.MethodDescriptor{
			{
				ID: "token", Interaction: toolauth.InteractionOneShot,
				Fields: []toolauth.FieldSpec{
					{
						Name: "host", Kind: toolauth.FieldURL, Required: true,
						MaxBytes: 2048, Default: "https://gitlab.com",
					},
					{Name: "token", Kind: toolauth.FieldSecret, Required: true, MaxBytes: 4 << 10},
				},
			},
			{
				ID: "device", Interaction: toolauth.InteractionInteractive,
				Fields: []toolauth.FieldSpec{
					{
						Name: "host", Kind: toolauth.FieldURL, Required: true,
						MaxBytes: 2048, Default: "https://gitlab.com",
					},
					{Name: "clientId", Kind: toolauth.FieldSecret, Required: true, MaxBytes: 4 << 10},
					{
						Name: "scope", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 1024, Default: "api",
						Pattern: `^[A-Za-z0-9:_-]+(?: [A-Za-z0-9:_-]+)*$`,
					},
				},
			},
		},
	}
}

func (adapter *Adapter) Status(ctx context.Context, subject toolauth.Subject) (toolauth.State, error) {
	status, err := adapter.controller.GlabAuthStatus(ctx, subject.UserID)
	if err != nil {
		return toolauth.State{}, err
	}
	state := toolauth.State{Tool: "glab", Identities: []toolauth.Identity{}}
	if status.Configured {
		method := toolauth.MethodID(status.Method)
		if method == "" {
			method = "token"
		}
		state.Identities = append(state.Identities, toolauth.Identity{
			Key: status.Host, Method: method,
			Attributes: map[string]string{"host": status.Host},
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
	if method != "device" {
		return nil, toolauth.ErrUnsupported
	}
	return adapter.beginDevice(ctx, subject, fields)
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
