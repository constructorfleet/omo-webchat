package privhelper

import (
	"context"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func (client *SocketClient) GCloudAuthAs(
	ctx context.Context,
	args privproto.GCloudAuthArgs,
) (privproto.GCloudAuthResult, error) {
	var result privproto.GCloudAuthResult
	_, err := call(client, ctx, callRequest[privproto.GCloudAuthArgs, privproto.GCloudAuthResult]{
		op: privproto.OpGCloudAuthAs, args: args, result: &result,
	})
	return result, err
}

func (fake *Fake) GCloudAuthAs(
	ctx context.Context,
	args privproto.GCloudAuthArgs,
) (privproto.GCloudAuthResult, error) {
	var result privproto.GCloudAuthResult
	err := invokeFake(fake, ctx, callRequest[privproto.GCloudAuthArgs, privproto.GCloudAuthResult]{
		op: privproto.OpGCloudAuthAs, args: args, result: &result,
	})
	return result, err
}
