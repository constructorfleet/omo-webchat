package privhelper

import (
	"context"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func (c *SocketClient) RuntimeGit(ctx context.Context, args privproto.RuntimeGitArgs) (privproto.RuntimeGitIdentity, error) {
	var result privproto.RuntimeGitIdentity
	_, err := call(c, ctx, callRequest[privproto.RuntimeGitArgs, privproto.RuntimeGitIdentity]{op: privproto.OpRuntimeGit, args: args, result: &result})
	return result, err
}

func (c *SocketClient) RuntimeGitLifecycle(ctx context.Context, args privproto.RuntimeGitArgs) (privproto.RuntimeGitState, error) {
	var result privproto.RuntimeGitState
	_, err := call(c, ctx, callRequest[privproto.RuntimeGitArgs, privproto.RuntimeGitState]{op: privproto.OpRuntimeGit, args: args, result: &result})
	return result, err
}

func (f *Fake) RuntimeGit(ctx context.Context, args privproto.RuntimeGitArgs) (privproto.RuntimeGitIdentity, error) {
	var result privproto.RuntimeGitIdentity
	err := invokeFake(f, ctx, callRequest[privproto.RuntimeGitArgs, privproto.RuntimeGitIdentity]{op: privproto.OpRuntimeGit, args: args, result: &result})
	return result, err
}

func (f *Fake) RuntimeGitLifecycle(ctx context.Context, args privproto.RuntimeGitArgs) (privproto.RuntimeGitState, error) {
	var result privproto.RuntimeGitState
	err := invokeFake(f, ctx, callRequest[privproto.RuntimeGitArgs, privproto.RuntimeGitState]{op: privproto.OpRuntimeGit, args: args, result: &result})
	return result, err
}
