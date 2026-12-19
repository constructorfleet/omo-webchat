//go:build runtimeqa && linux

package api

import (
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"golang.org/x/sys/unix"
)

type runtimeUIDActors struct {
	alice, bob, charlie  string
	shared, legacy, team string
	uidMin, uidMax       int
}

func runtimeUIDActorIDs(t *testing.T) runtimeUIDActors {
	t.Helper()
	caseID := os.Getenv("QA_CASE")
	if !regexp.MustCompile(`^[a-z0-9-]+$`).MatchString(caseID) {
		t.Fatalf("invalid QA_CASE %q", caseID)
	}
	min, err := strconv.Atoi(os.Getenv("QA_UID_MIN"))
	if err != nil {
		t.Fatalf("invalid QA_UID_MIN %q", os.Getenv("QA_UID_MIN"))
	}
	max, err := strconv.Atoi(os.Getenv("QA_UID_MAX"))
	if err != nil || min > max {
		t.Fatalf("invalid QA_UID_MAX %q", os.Getenv("QA_UID_MAX"))
	}
	return runtimeUIDActors{
		alice: "alice-" + caseID, bob: "bob-" + caseID, charlie: "charlie-" + caseID,
		shared: "ws-shared-" + caseID, legacy: "ws-legacy-" + caseID, team: "ws-team-" + caseID,
		uidMin: min, uidMax: max,
	}
}

func runtimeUIDBaseConfig(root, supervisorSocket string, actors runtimeUIDActors) *config.Config {
	return &config.Config{
		Root: filepath.Join(root, "projects"), StateDir: filepath.Join(root, "state"),
		HomesDir: os.Getenv("WORKSPACE_RUNTIME_QA_HOMES"), SystemFilesRoot: filepath.Join(root, "system-files"),
		MultiUser: true,
		UIDMin:    actors.uidMin, UIDMax: actors.uidMax, SupervisorSocket: supervisorSocket,
		MaxEngines: 4, EngineIdle: time.Hour,
	}
}

// TestRuntimeUIDGuestPrepare seeds the real guest identity/workspace stores
// and provisions actual kernel accounts through the production supervisor.
func TestRuntimeUIDGuestPrepare(t *testing.T) {
	if err := runtimeUIDGuestEnvironment(t); err != nil {
		t.Fatal(err)
	}
	actors := runtimeUIDActorIDs(t)
	root, evidence := os.Getenv("WORKSPACE_RUNTIME_QA_ROOT"), os.Getenv("WORKSPACE_RUNTIME_QA_EVIDENCE")
	supervisorSocket := os.Getenv("WORKSPACE_RUNTIME_SUPERVISOR_SOCKET")
	cfg := runtimeUIDBaseConfig(root, supervisorSocket, actors)
	shared, legacy, team := filepath.Join(cfg.Root, "shared"), filepath.Join(cfg.Root, "legacy"), filepath.Join(cfg.Root, "team")
	for _, dir := range []string{cfg.StateDir, cfg.HomesDir, cfg.Root, shared, legacy, team, evidence} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	for _, project := range []struct {
		id, path, control string
	}{
		{actors.shared, shared, "shared-control"},
		{actors.legacy, legacy, "legacy-control"},
		{actors.team, team, "team-control"},
	} {
		if err := os.WriteFile(filepath.Join(project.path, "shared-control.txt"), []byte(project.control), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(filepath.Join(project.path, "shared-control.txt"), 0o644); err != nil {
			t.Fatal(err)
		}
		qaGit(t, project.path, "init", "-q")
		if err := os.WriteFile(filepath.Join(project.path, ".git", "info", "exclude"), []byte("/.omo/\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		qaGit(t, project.path, "add", "shared-control.txt")
		qaGit(t, project.path, "-c", "user.name=Fixture", "-c", "user.email=fixture@invalid", "commit", "-qm", "guest source")
	}
	cursors, err := cursorstore.Open(filepath.Join(cfg.StateDir, "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, project := range []cursorstore.Workspace{
		{ID: actors.shared, Name: "shared", Path: shared},
		{ID: actors.legacy, Name: "legacy", Path: legacy},
		{ID: actors.team, Name: "team", Path: team},
	} {
		if err := cursors.SaveWorkspace(project); err != nil {
			t.Fatal(err)
		}
	}
	identities, err := openIdentityStore(filepath.Join(cfg.StateDir, "identity-v1.json"), cursors)
	if err != nil {
		t.Fatal(err)
	}
	for _, user := range []identity.User{
		{ID: actors.alice, DisplayName: "Alice", Email: "alice@example.com", EmailVerified: true, Admin: true, CreatedAt: time.Now().UTC()},
		{ID: actors.bob, DisplayName: "Bob", Email: "bob@example.com", EmailVerified: true, CreatedAt: time.Now().UTC()},
		{ID: actors.charlie, DisplayName: "Charlie", Email: "charlie@example.com", EmailVerified: true, CreatedAt: time.Now().UTC()},
	} {
		if err := identities.PutUser(user); err != nil {
			t.Fatal(err)
		}
	}
	for _, workspaceID := range []string{actors.shared, actors.legacy, actors.team} {
		if err := identities.PutGrant(identity.Grant{ProjectID: workspaceID, Principal: "user:" + actors.alice, Role: identity.RoleOwner}); err != nil {
			t.Fatal(err)
		}
	}
	if err := identities.PutGrant(identity.Grant{ProjectID: actors.shared, Principal: "user:" + actors.bob, Role: identity.RoleEditor}); err != nil {
		t.Fatal(err)
	}
	for _, workspaceID := range []string{actors.shared, actors.legacy, actors.team} {
		if err := identities.SetProjectProvisioning(workspaceID, identity.ProjectProvisioning, ""); err != nil {
			t.Fatal(err)
		}
	}
	supervisor := privhelper.NewClient(supervisorSocket)
	defer func() {
		if err := supervisor.Close(); err != nil {
			t.Errorf("close guest supervisor client: %v", err)
		}
	}()
	waitRuntimeUIDSupervisor(t, supervisor, cfg.Root)
	manager, err := accounts.New(identities, supervisor, cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	if err := manager.Startup(t.Context()); err != nil {
		t.Fatal(err)
	}
	alice, err := manager.Provision(t.Context(), actors.alice)
	if err != nil {
		t.Fatal(err)
	}
	bob, err := manager.Provision(t.Context(), actors.bob)
	if err != nil {
		t.Fatal(err)
	}
	envPath := filepath.Join(evidence, "actors.env")
	env := fmt.Sprintf(
		"QA_ALICE_ID=%s\nQA_ALICE_USERNAME=%s\nQA_ALICE_UID=%d\nQA_ALICE_GID=%d\nQA_ALICE_HOME=%s\nQA_BOB_ID=%s\nQA_BOB_USERNAME=%s\nQA_BOB_UID=%d\nQA_BOB_GID=%d\nQA_BOB_HOME=%s\nQA_CHARLIE_ID=%s\nQA_SHARED_WORKSPACE_ID=%s\nQA_LEGACY_WORKSPACE_ID=%s\nQA_TEAM_WORKSPACE_ID=%s\n",
		actors.alice, alice.Username, alice.UID, alice.GID, alice.Home,
		actors.bob, bob.Username, bob.UID, bob.GID, bob.Home, actors.charlie,
		actors.shared, actors.legacy, actors.team,
	)
	if err := os.WriteFile(envPath, []byte(env), 0o600); err != nil {
		t.Fatal(err)
	}
	qaJSON(t, filepath.Join(evidence, "actor-map.json"), map[string]any{
		"case": os.Getenv("QA_CASE"), "alice": alice, "bob": bob,
		"charlieUserID": actors.charlie, "sharedWorkspace": actors.shared,
		"legacyWorkspace": actors.legacy, "teamWorkspace": actors.team,
	})
}

func runtimeUIDGuestEnvironment(t *testing.T) error {
	t.Helper()
	for _, key := range []string{"WORKSPACE_RUNTIME_QA_ROOT", "WORKSPACE_RUNTIME_QA_EVIDENCE", "WORKSPACE_RUNTIME_QA_HOMES", "WORKSPACE_RUNTIME_SUPERVISOR_SOCKET", "QA_SERVER_UID"} {
		if os.Getenv(key) == "" {
			return fmt.Errorf("%s is required inside the contained two-user guest", key)
		}
	}
	expected, err := strconv.Atoi(os.Getenv("QA_SERVER_UID"))
	if err != nil || os.Geteuid() != expected || expected == 0 {
		return fmt.Errorf("guest preparation must run as the unprivileged server account: euid=%d expected=%q", os.Geteuid(), os.Getenv("QA_SERVER_UID"))
	}
	root := os.Getenv("WORKSPACE_RUNTIME_QA_ROOT")
	var filesystem unix.Statfs_t
	if err := unix.Statfs(root, &filesystem); err != nil {
		return err
	}
	if filesystem.Type != 0xef53 {
		return fmt.Errorf("guest root filesystem=%#x, want ext4", filesystem.Type)
	}
	return nil
}
