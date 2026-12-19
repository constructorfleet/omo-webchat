//go:build runtimeqa && linux

package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"github.com/DevNewbie1826/omo-webchat/internal/accounts"
	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
	"golang.org/x/sys/unix"
)

type runtimeUIDSharedQA struct {
	q                   *primaryQA
	model               *runtimeUIDFakeModel
	supervisor          privhelper.Client
	accounts            map[string]identity.Account
	actors              runtimeUIDActors
	identities          *identity.Store
	cursors             *cursorstore.Store
	teamID              string
	workspace           string
	sharedHead          string
	sharedCommit        string
	root                string
	evidence            string
	base                string
	aliceSharedSession  string
	sharedChatID        string
	privateSessionFile  string
	privateCWD          string
	privateDirtyPath    string
	privateConflictPath string
	aliceClient         *http.Client
	bobClient           *http.Client
}

func newRuntimeUIDSharedQA(t *testing.T) *runtimeUIDSharedQA {
	t.Helper()
	for _, key := range []string{"WORKSPACE_RUNTIME_QA_ROOT", "WORKSPACE_RUNTIME_QA_EVIDENCE", "WORKSPACE_RUNTIME_QA_HOMES", "WORKSPACE_RUNTIME_ENGINE_DIR", "WORKSPACE_RUNTIME_FAKE_MODEL", "WORKSPACE_RUNTIME_SUPERVISOR_SOCKET"} {
		if os.Getenv(key) == "" {
			t.Fatalf("%s is required inside the contained two-user guest", key)
		}
	}
	if expected, err := strconv.Atoi(os.Getenv("QA_SERVER_UID")); err != nil || os.Geteuid() != expected || expected == 0 {
		t.Fatalf("API integration must run as the unprivileged guest server account: euid=%d expected=%q", os.Geteuid(), os.Getenv("QA_SERVER_UID"))
	}
	root := os.Getenv("WORKSPACE_RUNTIME_QA_ROOT")
	evidence := os.Getenv("WORKSPACE_RUNTIME_QA_EVIDENCE")
	engineDir := os.Getenv("WORKSPACE_RUNTIME_ENGINE_DIR")
	stateDir := filepath.Join(root, "state")
	actors := runtimeUIDActorIDs(t)
	cfg := runtimeUIDBaseConfig(root, os.Getenv("WORKSPACE_RUNTIME_SUPERVISOR_SOCKET"), actors)
	projectRoot := cfg.Root
	workspace := filepath.Join(projectRoot, "shared")
	sharedHead := qaGit(t, workspace, "rev-parse", "HEAD")
	agentDir := filepath.Join(root, "agent")
	serverHome := filepath.Join(root, "server-home")
	for _, dir := range []string{evidence, agentDir, serverHome, cfg.SystemFilesRoot,
		filepath.Join(root, "memory"), filepath.Join(root, "tmp"), filepath.Join(root, "cache")} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	var filesystem unix.Statfs_t
	if err := unix.Statfs(root, &filesystem); err != nil {
		t.Fatal(err)
	}
	if filesystem.Type != 0xef53 {
		t.Fatalf("two-user QA root filesystem=%#x, want ext4", filesystem.Type)
	}
	model := startRuntimeUIDFakeModel(t, os.Getenv("WORKSPACE_RUNTIME_FAKE_MODEL"))
	idp, issuer := startRuntimeUIDIdentityProvider(t)
	port := runtimeUIDPort(t)
	base := "http://127.0.0.1:" + strconv.Itoa(port)
	cfg.Host, cfg.Port, cfg.Password, cfg.PublicURL = "127.0.0.1", port, "runtime-qa", base
	cfg.OIDCIssuer, cfg.OIDCClientID, cfg.OIDCClientSecret = issuer, oidcTestClientID, oidcTestClientSecret
	cfg.OIDCScopes = []string{"openid", "email", "profile"}
	cfg.AdminEmails = []string{"alice@example.com"}
	cfg.Registration = config.RegistrationOpen
	for key, value := range map[string]string{
		"HOME": serverHome, "OMO_CODING_AGENT_DIR": agentDir, "SENPI_CODING_AGENT_DIR": agentDir,
		"OMO_MEMORY_HOME": filepath.Join(root, "memory"), "OMO_RUNTIME": "node", "SENPI_RUNTIME": "node",
		"OMO_DISABLE_POSTHOG": "1", "CHAT_PI_BINARY": filepath.Join(engineDir, "bin", "omo.js"),
		"TMPDIR": filepath.Join(root, "tmp"), "TMP": filepath.Join(root, "tmp"), "TEMP": filepath.Join(root, "tmp"),
		"XDG_CACHE_HOME": filepath.Join(root, "cache"), "NODE_DISABLE_COMPILE_CACHE": "",
		"NODE_OPTIONS": "", "NODE_COMPILE_CACHE": filepath.Join(root, "cache", "node"),
		"PATH": "/usr/local/bin:/usr/bin:/bin",
	} {
		t.Setenv(key, value)
	}
	globalModels, globalSettings, err := runtimeUIDModelFiles(model.url)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(agentDir, "models.json"), globalModels, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(agentDir, "settings.json"), globalSettings, 0o600); err != nil {
		t.Fatal(err)
	}

	cursors, err := cursorstore.Open(filepath.Join(stateDir, "state-v2.json"))
	if err != nil {
		t.Fatal(err)
	}
	identities, err := openIdentityStore(filepath.Join(stateDir, "identity-v1.json"), cursors)
	if err != nil {
		t.Fatal(err)
	}
	for _, link := range []identity.Identity{
		{Issuer: issuer, Subject: "alice-sub", UserID: actors.alice},
		{Issuer: issuer, Subject: "bob-sub", UserID: actors.bob},
		{Issuer: issuer, Subject: "charlie-sub", UserID: actors.charlie},
	} {
		if err := identities.PutIdentity(link); err != nil {
			t.Fatal(err)
		}
	}

	supervisor := privhelper.NewClient(cfg.SupervisorSocket)
	t.Cleanup(func() {
		if err := supervisor.Close(); err != nil {
			t.Errorf("close guest supervisor client: %v", err)
		}
	})
	waitRuntimeUIDSupervisor(t, supervisor, projectRoot)
	accountManager, err := accounts.New(identities, supervisor, cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	if err := accountManager.Startup(t.Context()); err != nil {
		t.Fatal(err)
	}
	// Guest preparation already provisioned these actors through the real
	// supervisor; this pass confirms their stored mappings before the API Run.
	actorAccounts := make(map[string]identity.Account, 2)
	for _, userID := range []string{actors.alice, actors.bob} {
		account, err := accountManager.Provision(t.Context(), userID)
		if err != nil {
			t.Fatalf("provision actor %s: %v", userID, err)
		}
		actorAccounts[userID] = account
		if err := writeRuntimeUIDAccountFiles(t.Context(), supervisor, account, globalModels, globalSettings); err != nil {
			t.Fatalf("configure actor %s fake provider: %v", userID, err)
		}
	}
	q := &primaryQA{
		t: t, root: root, base: base, evidence: evidence, agent: agentDir, cfg: cfg,
		startupTimeout: 15 * time.Minute,
	}
	t.Cleanup(func() {
		q.stop()
		qaJSON(t, filepath.Join(evidence, "runtime-uid-shared-wire.json"), q.wire)
	})
	q.start()
	idp.waitReady(t)
	aliceClient := runtimeUIDOIDCLogin(t, base, "alice-sub", actors.alice)
	bobClient := runtimeUIDOIDCLogin(t, base, "bob-sub", actors.bob)
	for _, workspaceID := range []string{actors.shared, actors.legacy, actors.team} {
		waitRuntimeUIDWorkspaceReady(t, aliceClient, base, workspaceID)
	}
	return &runtimeUIDSharedQA{
		q: q, model: model, supervisor: supervisor, accounts: actorAccounts,
		actors: actors, identities: identities, cursors: cursors, workspace: workspace,
		sharedHead: sharedHead,
		root:       root, evidence: evidence, base: base, aliceClient: aliceClient, bobClient: bobClient,
	}
}

func waitRuntimeUIDWorkspaceReady(t *testing.T, client *http.Client, base, workspaceID string) {
	t.Helper()
	deadline := time.NewTimer(60 * time.Second)
	defer deadline.Stop()
	ticker := time.NewTicker(25 * time.Millisecond)
	defer ticker.Stop()
	for {
		result := runtimeUIDGet(t, client, base+"/api/workspaces")
		if result.Status != http.StatusOK {
			t.Fatalf("list workspaces while awaiting provisioning: HTTP %d %s", result.Status, result.Body)
		}
		var workspaces []workspaceResponse
		if err := json.Unmarshal([]byte(result.Body), &workspaces); err != nil {
			t.Fatal(err)
		}
		for _, workspace := range workspaces {
			if workspace.ID != workspaceID {
				continue
			}
			switch workspace.Status {
			case string(identity.ProjectProvisioningReady):
				return
			case string(identity.ProjectProvisioningFailed):
				t.Fatalf("workspace %s provisioning failed: %s", workspaceID, workspace.ProvisioningError)
			}
		}
		select {
		case <-t.Context().Done():
			t.Fatal(t.Context().Err())
		case <-deadline.C:
			t.Fatalf("workspace %s did not become ready", workspaceID)
		case <-ticker.C:
		}
	}
}

func waitRuntimeUIDSupervisor(t *testing.T, client privhelper.Client, root string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	delay := 5 * time.Millisecond
	var last error
	for {
		result, err := client.ProbeACL(ctx, privproto.ProbeACLArgs{Path: root})
		if err == nil && result.Supported {
			return
		}
		if err == nil {
			t.Fatalf("guest filesystem does not support ACLs: %+v", result)
		}
		last = err
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			t.Fatalf("root supervisor did not become ready: %v", last)
		case <-timer.C:
		}
		if delay < 100*time.Millisecond {
			delay *= 2
		}
	}
}

func runtimeUIDModelFiles(providerURL string) ([]byte, []byte, error) {
	models, err := json.Marshal(map[string]any{"providers": map[string]any{"local": map[string]any{
		"baseUrl": providerURL + "/v1", "api": "openai-completions", "apiKey": "webchat-shared-qa",
		"models": []any{map[string]any{
			"id": "fake", "name": "Deterministic two-user QA", "reasoning": false,
			"input": []string{"text"}, "contextWindow": 128000, "maxTokens": 1024,
			"cost": map[string]int{"input": 0, "output": 0, "cacheRead": 0, "cacheWrite": 0},
		}},
	}}})
	if err != nil {
		return nil, nil, err
	}
	settings := []byte(`{"defaultProvider":"local","defaultModel":"fake","compaction":{"keepRecentTokens":0}}`)
	return models, settings, nil
}

func writeRuntimeUIDAccountFiles(ctx context.Context, supervisor privhelper.Client, account identity.Account, models, settings []byte) error {
	for path, content := range map[string][]byte{
		filepath.Join(account.Home, ".omo", "agent", "models.json"):   models,
		filepath.Join(account.Home, ".omo", "agent", "settings.json"): settings,
	} {
		if err := supervisor.WriteFileAs(ctx, privproto.WriteFileAsArgs{
			Username: account.Username, Path: path,
			ContentBase64: base64.StdEncoding.EncodeToString(content), Mode: 0o600,
		}); err != nil {
			return err
		}
	}
	return nil
}
