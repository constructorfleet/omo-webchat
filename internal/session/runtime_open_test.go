package session

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	goruntime "runtime"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/omorpc"
	runtime "github.com/DevNewbie1826/omo-webchat/internal/workspaceruntime"
)

func TestRuntimeOpen_refuses_engine_that_ignores_registered_profile(t *testing.T) {
	// Given: a real registration and a lying wire fixture which ignores profiles.
	root := t.TempDir()
	service := runtime.New(filepath.Join(root, "registry"), runtime.LocalBackend{})
	req := runtime.Request{WorkspaceID: "ws", WorkspaceRoot: t.TempDir(), ChatID: "chat", Owner: "local", OwnerKey: "local", AgentDir: filepath.Join(root, "agent")}
	d := newDaemon(t)
	d.SetCapabilities([]string{"multi_session", "extension_events", "workspace_runtime_v1"})
	d.SetIgnoreWorkspaceRuntime(true)
	client := dial(t, d)
	store := newMemStore()
	mgr := NewManager(Config{Client: client, Store: store, RuntimeFor: func(ctx context.Context, id string) (*runtime.Profile, error) {
		record, err := service.Ensure(ctx, req)
		if err != nil {
			return nil, err
		}
		return &record.Profile, nil
	}})
	t.Cleanup(func() { mustOK(t, mgr.CloseAll(context.Background())) })
	// When
	_, _, detach, err := mgr.Acquire(t.Context(), testChat{id: "chat", cwd: req.WorkspaceRoot}, newRecorder(32))
	if detach != nil {
		detach()
	}
	// Then: an ignored profile must never publish a runnable session or cursor.
	if goruntime.GOOS != "linux" {
		if !errors.Is(err, runtime.ErrUnsupported) || d.RequestCount(omorpc.CmdOpenSession) != 0 {
			t.Fatalf("unsupported platform runtime admission = %v; opens=%d", err, d.RequestCount(omorpc.CmdOpenSession))
		}
		return
	}
	if !errors.Is(err, runtime.ErrInvalid) {
		t.Fatalf("unprofiled engine admission = %v", err)
	}
	open := d.LastRequest(omorpc.CmdOpenSession)
	raw, err := json.Marshal(open["workspaceRuntime"])
	if err != nil {
		t.Fatal(err)
	}
	var sent runtime.Profile
	if err := json.Unmarshal(raw, &sent); err != nil {
		t.Fatal(err)
	}
	registered, err := service.Lookup("chat")
	if err != nil {
		t.Fatal(err)
	}
	if sent != registered.Profile || open["cwd"] != registered.CWD() {
		t.Fatalf("profile/CWD handoff = %v", open)
	}
	if store.stored("chat").SessionFile != "" {
		t.Fatal("ignored profile became durable identity")
	}
}

func TestRuntimeOpen_does_not_contact_engine_when_registration_fails(t *testing.T) {
	// Given
	d := newDaemon(t)
	client := dial(t, d)
	mgr := NewManager(Config{Client: client, Store: newMemStore(), RuntimeFor: func(context.Context, string) (*runtime.Profile, error) { return nil, runtime.ErrRetained }})
	t.Cleanup(func() { mustOK(t, mgr.CloseAll(context.Background())) })
	// When
	_, _, _, err := mgr.Acquire(t.Context(), testChat{id: "chat", cwd: t.TempDir()}, newRecorder(32))
	// Then
	if !errors.Is(err, runtime.ErrRetained) || d.RequestCount(omorpc.CmdOpenSession) != 0 {
		t.Fatalf("registration barrier = %v; opens=%d", err, d.RequestCount(omorpc.CmdOpenSession))
	}
}

func TestRuntimeOpen_refuses_stock_before_native_file_creation(t *testing.T) {
	// Given: a stock engine without the managed-profile capability.
	d := newDaemon(t)
	client := dial(t, d)
	mgr := NewManager(Config{Client: client, Store: newMemStore(), RuntimeFor: func(context.Context, string) (*runtime.Profile, error) {
		return &runtime.Profile{Version: 1, Mode: "isolated"}, nil
	}})
	t.Cleanup(func() { mustOK(t, mgr.CloseAll(context.Background())) })
	// When
	_, _, _, err := mgr.Acquire(t.Context(), testChat{id: "chat", cwd: t.TempDir()}, newRecorder(32))
	// Then: no unmanaged transcript can be created before rejection.
	var capability *runtime.CapabilityError
	if !errors.As(err, &capability) || capability.Code != "workspace_runtime_required" || d.RequestCount(omorpc.CmdOpenSession) != 0 {
		t.Fatalf("stock admission: %v; opens=%d", err, d.RequestCount(omorpc.CmdOpenSession))
	}
}
