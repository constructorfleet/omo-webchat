//go:build linux

package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func Test_applyACL_preserves_private_boundaries_when_replaying(t *testing.T) {
	for _, boundary := range []string{"project/.omo/webchat-runtime", alice + "/.omo/agent/sessions/webchat-runtime"} {
		t.Run(boundary, func(t *testing.T) {
			// Given: a private namespace with a transcript, beside ordinary config.
			fx := newFixture(t)
			fx.server.run = execRunner{}
			base := fx.root
			if boundary != "project/.omo/webchat-runtime" {
				base = fx.homes
			}
			private := filepath.Join(base, boundary)
			if err := os.MkdirAll(private, 0o700); err != nil {
				t.Fatal(err)
			}
			secret := filepath.Join(private, "canary")
			if err := os.WriteFile(secret, []byte("private"), 0o600); err != nil {
				t.Fatal(err)
			}
			before, beforeFile := getfacl(t, private), getfacl(t, secret)
			// When: replay reaches the ancestor through the supervisor protocol.
			fx.ok(t, privproto.OpApplyACL, aclArgs(filepath.Dir(private), true, true))
			// Then: neither private access nor inheritance is widened.
			if got := getfacl(t, private); got != before {
				t.Errorf("private boundary ACL changed: before=%s after=%s", before, got)
			}
			if got := getfacl(t, secret); got != beforeFile {
				t.Errorf("private descendant ACL changed: before=%s after=%s", beforeFile, got)
			}
		})
	}
}

func Test_applyACL_refuses_direct_private_targets(t *testing.T) {
	for _, relative := range []string{"project/.omo/webchat-runtime", "project/.omo/webchat-runtime/v1/chat", "project/.omo/agent/sessions/webchat-runtime/v1/chat"} {
		t.Run(relative, func(t *testing.T) {
			// Given: an existing private directory.
			fx := newFixture(t)
			path := filepath.Join(fx.root, relative)
			if err := os.MkdirAll(path, 0o700); err != nil {
				t.Fatal(err)
			}
			// When: a direct ACL change is requested.
			_, rpcErr := fx.call(t, privproto.OpApplyACL, aclArgs(path, false, true))
			// Then: no command is admitted.
			mustCode(t, rpcErr, privproto.CodeRejected)
			if len(fx.runner.recorded()) != 0 {
				t.Fatal("private path reached setfacl")
			}
		})
	}
}
