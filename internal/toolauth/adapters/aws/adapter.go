package aws

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth"
	"github.com/DevNewbie1826/omo-webchat/internal/toolauth/awssso"
)

type Controller interface {
	AWSAuthStatus(context.Context, string) (accounts.AWSAuth, error)
	SetAWSAPIAuth(context.Context, string, accounts.AWSAPIAuthInput) error
	SetAWSRolesAnywhereAuth(context.Context, string, accounts.AWSRolesAnywhereInput) error
	SetAWSSSOAuth(context.Context, string, awssso.State) error
	DeleteAWSAuth(context.Context, string) error
}

type Adapter struct {
	context    context.Context
	controller Controller
	available  bool
	sso        *awssso.Client
	now        func() time.Time
	after      func(time.Duration) <-chan time.Time
}

func New(ctx context.Context, controller Controller, available bool) *Adapter {
	return &Adapter{
		context: ctx, controller: controller, available: available,
		sso: awssso.NewClient(&http.Client{Timeout: 15 * time.Second}),
		now: time.Now, after: time.After,
	}
}

func (adapter *Adapter) Descriptor() toolauth.ToolDescriptor {
	return toolauth.ToolDescriptor{
		ID: "aws", Binary: "/usr/local/bin/aws", Available: adapter.available,
		Methods: []toolauth.MethodDescriptor{
			{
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
			},
			{
				ID: "sso-device", Interaction: toolauth.InteractionInteractive,
				Fields: []toolauth.FieldSpec{
					{
						Name: "profile", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Default: "default", Pattern: `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`,
					},
					{Name: "startUrl", Kind: toolauth.FieldURL, Required: true, MaxBytes: 2048},
					{
						Name: "ssoRegion", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Pattern: `^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$`,
					},
					{
						Name: "accountId", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 12, Pattern: `^[0-9]{12}$`,
					},
					{
						Name: "roleName", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Pattern: `^[A-Za-z0-9+=,.@_-]{1,64}$`,
					},
					{
						Name: "region", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Pattern: `^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$`,
					},
				},
			},
			{
				ID: "roles-anywhere", Interaction: toolauth.InteractionOneShot,
				Fields: []toolauth.FieldSpec{
					{
						Name: "profile", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Default: "default", Pattern: `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`,
					},
					{
						Name: "region", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 64, Pattern: `^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$`,
					},
					{
						Name: "certificate", Kind: toolauth.FieldSecretMultiline,
						Required: true, MaxBytes: 64 << 10,
					},
					{
						Name: "privateKey", Kind: toolauth.FieldSecretMultiline,
						Required: true, MaxBytes: 64 << 10,
					},
					{
						Name: "trustAnchorArn", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 256, Pattern: `^arn:(aws|aws-us-gov|aws-cn):rolesanywhere:[a-z0-9-]+:[0-9]{12}:trust-anchor/[A-Za-z0-9-]+$`,
					},
					{
						Name: "rolesProfileArn", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 256, Pattern: `^arn:(aws|aws-us-gov|aws-cn):rolesanywhere:[a-z0-9-]+:[0-9]{12}:profile/[A-Za-z0-9-]+$`,
					},
					{
						Name: "roleArn", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 2048, Pattern: `^arn:(aws|aws-us-gov|aws-cn):iam::[0-9]{12}:role/[A-Za-z0-9+=,.@_/-]+$`,
					},
					{
						Name: "sessionDuration", Kind: toolauth.FieldText, Required: true,
						MaxBytes: 5, Default: "3600", Pattern: `^[0-9]{3,5}$`,
					},
				},
			},
		},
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

func (adapter *Adapter) Begin(
	ctx context.Context,
	subject toolauth.Subject,
	method toolauth.MethodID,
	fields toolauth.Fields,
) (toolauth.Flow, error) {
	if method != "sso-device" {
		return nil, toolauth.ErrUnsupported
	}
	return adapter.beginSSO(ctx, subject, fields)
}

func (adapter *Adapter) Submit(
	ctx context.Context,
	subject toolauth.Subject,
	method toolauth.MethodID,
	fields toolauth.Fields,
) (toolauth.State, error) {
	switch method {
	case "api-credentials":
		if err := adapter.submitAPI(ctx, subject, fields); err != nil {
			return toolauth.State{}, err
		}
	case "roles-anywhere":
		if err := adapter.submitRolesAnywhere(ctx, subject, fields); err != nil {
			return toolauth.State{}, err
		}
	default:
		return toolauth.State{}, toolauth.ErrUnsupported
	}
	return adapter.Status(ctx, subject)
}

func (adapter *Adapter) submitAPI(
	ctx context.Context,
	subject toolauth.Subject,
	fields toolauth.Fields,
) error {
	return adapter.controller.SetAWSAPIAuth(
		ctx, subject.UserID, accounts.AWSAPIAuthInput{
			Profile: fields["profile"].Reveal(), AccessKeyID: fields["accessKeyId"].Reveal(),
			SecretAccessKey: fields["secretAccessKey"].Reveal(),
			SessionToken:    fields["sessionToken"].Reveal(), Region: fields["region"].Reveal(),
		},
	)
}

func (adapter *Adapter) submitRolesAnywhere(
	ctx context.Context,
	subject toolauth.Subject,
	fields toolauth.Fields,
) error {
	duration, err := strconv.Atoi(fields["sessionDuration"].Reveal())
	if err != nil {
		return toolauth.ErrInvalid
	}
	return adapter.controller.SetAWSRolesAnywhereAuth(
		ctx, subject.UserID, accounts.AWSRolesAnywhereInput{
			Profile: fields["profile"].Reveal(), Region: fields["region"].Reveal(),
			CertificatePEM:  fields["certificate"].Reveal(),
			PrivateKeyPEM:   fields["privateKey"].Reveal(),
			TrustAnchorARN:  fields["trustAnchorArn"].Reveal(),
			RolesProfileARN: fields["rolesProfileArn"].Reveal(),
			RoleARN:         fields["roleArn"].Reveal(), SessionDuration: duration,
		},
	)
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
