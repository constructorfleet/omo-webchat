package github

import (
	"context"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
)

type Controller interface {
	ToolAuthStatus(context.Context, string, accounts.ToolAuthID) (accounts.ToolAuth, error)
	SetToolAuth(context.Context, string, accounts.ToolAuthID, string) error
	DeleteToolAuth(context.Context, string, accounts.ToolAuthID) error
	BeginGitHubLogin(context.Context, string) (accounts.GitHubLoginSession, error)
	PollGitHubLogin(context.Context, string, string) (accounts.GitHubLoginState, error)
	CancelGitHubLogin(context.Context, string, string) error
}

type Adapter struct {
	controller Controller
	context    context.Context
	now        func() time.Time
	after      func(time.Duration) <-chan time.Time
}

func New(ctx context.Context, controller Controller) *Adapter {
	return &Adapter{
		controller: controller, context: ctx,
		now: time.Now, after: time.After,
	}
}

func (adapter *Adapter) Descriptor() toolauth.ToolDescriptor {
	return toolauth.ToolDescriptor{
		ID: "github", Binary: "/usr/local/bin/gh", Available: true,
		Methods: []toolauth.MethodDescriptor{
			{
				ID: "token", Interaction: toolauth.InteractionOneShot,
				Fields: []toolauth.FieldSpec{{
					Name: "token", Kind: toolauth.FieldSecret, Required: true, MaxBytes: 4 << 10,
				}},
			},
			{ID: "device", Interaction: toolauth.InteractionInteractive},
		},
	}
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
	if len(fields) != 0 {
		return nil, toolauth.ErrInvalid
	}
	return adapter.beginDevice(ctx, subject)
}

func (adapter *Adapter) Status(ctx context.Context, subject toolauth.Subject) (toolauth.State, error) {
	status, err := adapter.controller.ToolAuthStatus(ctx, subject.UserID, accounts.ToolAuthGitHub)
	if err != nil {
		return toolauth.State{}, err
	}
	state := toolauth.State{Tool: "github", Identities: []toolauth.Identity{}}
	if status.Configured {
		method := status.Method
		if method == "" {
			method = "token"
		}
		state.Identities = append(state.Identities, toolauth.Identity{
			Key: "default", Method: toolauth.MethodID(method), Attributes: map[string]string{},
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
	if err := adapter.controller.SetToolAuth(
		ctx, subject.UserID, accounts.ToolAuthGitHub, fields["token"].Reveal(),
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
	if identityKey != "default" {
		return toolauth.State{}, toolauth.ErrNotFound
	}
	if err := adapter.controller.DeleteToolAuth(ctx, subject.UserID, accounts.ToolAuthGitHub); err != nil {
		return toolauth.State{}, err
	}
	return adapter.Status(ctx, subject)
}
