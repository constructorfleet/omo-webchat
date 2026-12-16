package privhelper

import (
	"context"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func (c *SocketClient) ProvisionRuntime(ctx context.Context, args privproto.ProvisionRuntimeArgs) (privproto.ProvisionRuntimeResult, error) {
	var result privproto.ProvisionRuntimeResult
	_, err := call(c, ctx, callRequest[privproto.ProvisionRuntimeArgs, privproto.ProvisionRuntimeResult]{op: privproto.OpProvisionRuntime, args: args, result: &result})
	return result, err
}

func (f *Fake) ProvisionRuntime(ctx context.Context, args privproto.ProvisionRuntimeArgs) (privproto.ProvisionRuntimeResult, error) {
	var result privproto.ProvisionRuntimeResult
	err := invokeFake(f, ctx, callRequest[privproto.ProvisionRuntimeArgs, privproto.ProvisionRuntimeResult]{op: privproto.OpProvisionRuntime, args: args, result: &result})
	return result, err
}
