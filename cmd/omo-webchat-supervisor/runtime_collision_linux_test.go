//go:build linux

package main

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestRuntimeNamespace_refuses_collisions_when_reserved_name_exists(t *testing.T) {
	for _, kind := range []string{"directory", "symlink", "file"} {
		t.Run(kind, func(t *testing.T) {
			// Given: an unregistered object, not an authoritative marker.
			fx, project := runtimeFixture(t)
			path := filepath.Join(project, ".omo", "webchat-runtime")
			var err error
			switch kind {
			case "directory":
				err = os.Mkdir(path, 0o711)
			case "symlink":
				err = os.Symlink(fx.outside, path)
			case "file":
				err = os.WriteFile(path, []byte("collision"), 0o600)
			default:
				t.Fatal(kind)
			}
			if err != nil {
				t.Fatal(err)
			}
			before := getfacl(t, fx.outside)
			// When: provisioning encounters the collision.
			_, rpcErr := fx.call(t, privproto.OpProvisionRuntime, runtimeRequest(project))
			// Then: no adoption or modification through the link is allowed.
			if rpcErr == nil {
				t.Fatal("unregistered object adopted")
			}
			if got := getfacl(t, fx.outside); got != before {
				t.Fatalf("outside ACL changed: %s", got)
			}
		})
	}
}

func TestRuntimeNamespace_preserves_privacy_when_boundary_is_renamed(t *testing.T) {
	// Given: a registered namespace renamed by a writer of its shared parent.
	fx, project := runtimeFixture(t)
	fx.ok(t, privproto.OpProvisionRuntime, runtimeRequest(project))
	alias := filepath.Join(project, "moved")
	if err := os.Rename(filepath.Join(project, ".omo", "webchat-runtime"), alias); err != nil {
		t.Fatal(err)
	}
	before := getfacl(t, alias)
	// When: a broad recursive replay encounters its new name.
	fx.ok(t, privproto.OpApplyACL, aclArgs(project, true, true))
	// Then: registered identity protects it before any ACL call.
	if got := getfacl(t, alias); got != before {
		t.Fatalf("renamed namespace widened: %s", got)
	}
}

func TestRuntimeNamespace_refuses_direct_acl_when_private_ancestor_is_renamed(t *testing.T) {
	// Given: a renamed boundary with a file not individually registered.
	fx, project := runtimeFixture(t)
	fx.ok(t, privproto.OpProvisionRuntime, runtimeRequest(project))
	alias := filepath.Join(project, "moved")
	if err := os.Rename(filepath.Join(project, ".omo", "webchat-runtime"), alias); err != nil {
		t.Fatal(err)
	}
	secret := filepath.Join(alias, "canary")
	if err := os.WriteFile(secret, []byte("private"), 0o600); err != nil {
		t.Fatal(err)
	}
	// When: the caller targets the descendant directly, bypassing lexical names.
	_, rpcErr := fx.call(t, privproto.OpApplyACL, aclArgs(secret, false, false))
	// Then: ancestor identity denies admission.
	mustCode(t, rpcErr, privproto.CodeRejected)
}

func TestRuntimeNamespace_refuses_stale_account_when_uid_changes(t *testing.T) {
	// Given: a valid name with stale allocation identity.
	fx, project := runtimeFixture(t)
	args := runtimeRequest(project)
	args["uid"] = os.Getuid() + 1
	// When: the server receives the stale request.
	_, rpcErr := fx.call(t, privproto.OpProvisionRuntime, args)
	// Then: no replacement account acquires the old namespace.
	mustCode(t, rpcErr, privproto.CodeRejected)
}
