package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/config"
	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privhelper"
	"github.com/DevNewbie1826/omo-webchat/internal/wsbridge"
)

func TestCreateWorkspace_returnsProvisioningStateBeforeSetupCompletes(t *testing.T) {
	f := newWorkspaceCreationFixture(t, &config.Config{MultiUser: true})
	f.server.projectLifecycle = &projectLifecycleCallRecorder{identities: f.identities}
	path := filepath.Join(f.root, "new-project")

	response := f.create("owner", "New project", path)

	var body struct {
		Status string `json:"status"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusCreated || body.Status != "provisioning" {
		t.Fatalf("create response = %d %s, want 201 with status provisioning", response.Code, response.Body.String())
	}
}

func TestCreateWorkspaceImportsVersionedWebchatHookSelectionAndOptions(t *testing.T) {
	f := newWorkspaceCreationFixture(t, &config.Config{})
	path := filepath.Join(f.root, "configured-project")
	configDir := filepath.Join(path, ".senpi")
	if err := os.MkdirAll(configDir, 0o700); err != nil {
		t.Fatal(err)
	}
	nativeConfig := []byte(`{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"echo native"}]}]},"webchat":{"version":1,"enabledHooks":["context-bootstrap","approval-gate","fetchDefaultBranch"],"options":{"vector-index-cleanup":{"vectorIndex":{"command":"vector-index-cli","args":["delete-session","{sessionId}"]}}}}}`)
	configPath := filepath.Join(configDir, "hooks.json")
	if err := os.WriteFile(configPath, nativeConfig, 0o600); err != nil {
		t.Fatal(err)
	}

	response := f.create("owner", "Configured project", path)
	if response.Code != http.StatusCreated {
		t.Fatalf("create configured project: status %d, body %s", response.Code, response.Body.String())
	}
	var created cursorstore.Workspace
	for _, workspace := range f.server.cursors.ListWorkspaces() {
		if workspace.Path == path {
			created = workspace
			break
		}
	}
	if created.ID == "" {
		t.Fatal("created project was not stored")
	}
	selected := f.server.cursors.ProjectHooks(created.ID)
	selectedSet := make(map[string]bool, len(selected))
	for _, id := range selected {
		selectedSet[id] = true
	}
	for _, id := range []string{"context-bootstrap", "approval-gate", "fetchDefaultBranch"} {
		if !selectedSet[id] {
			t.Errorf("imported project hook selection %v is missing %q", selected, id)
		}
	}
	if len(selected) != 3 {
		t.Errorf("imported project hook selection = %v, want three known hook IDs", selected)
	}
	options := f.server.cursors.ProjectHookOptions(created.ID)
	wantOptions := map[string]any{
		"vectorIndex": map[string]any{
			"command": "vector-index-cli",
			"args":    []any{"delete-session", "{sessionId}"},
		},
	}
	var importedOptions map[string]any
	if err := json.Unmarshal(options["vector-index-cleanup"], &importedOptions); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(importedOptions, wantOptions) {
		t.Fatalf("imported owner-private options = %#v, want %#v", importedOptions, wantOptions)
	}
	settingsResponse := serveAs(f.server.Handler(), f.tokens["owner"], httptest.NewRequest(
		http.MethodGet, "/api/workspaces/"+created.ID+"/hooks", nil))
	if settingsResponse.Code != http.StatusOK {
		t.Fatalf("read imported project hooks: status %d, body %s", settingsResponse.Code, settingsResponse.Body.String())
	}
	runtimePath, err := projectHookRuntimeConfigPath(os.Getenv("OMO_CODING_AGENT_DIR"), path)
	if err != nil {
		t.Fatal(err)
	}
	runtimeContent, err := os.ReadFile(runtimePath)
	if err != nil {
		t.Fatal(err)
	}
	var runtimeConfig projectHookRuntimeConfig
	if err := json.Unmarshal(runtimeContent, &runtimeConfig); err != nil {
		t.Fatal(err)
	}
	var runtimeOptions map[string]any
	if err := json.Unmarshal(runtimeConfig.Options["vector-index-cleanup"], &runtimeOptions); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(runtimeConfig.EnabledHooks, selected) || !reflect.DeepEqual(runtimeOptions, wantOptions) {
		t.Fatalf("project runtime config = %+v, want selection %v and imported options", runtimeConfig, selected)
	}
	after, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(after) != string(nativeConfig) {
		t.Fatalf("project-created hook import changed native config: got %s, want %s", after, nativeConfig)
	}
}

func TestCreateWorkspaceKeepsImportedHooksBeforeMultiUserOwnerProvisioning(t *testing.T) {
	f := newWorkspaceCreationFixture(t, &config.Config{MultiUser: true})
	path := filepath.Join(f.root, "configured-project")
	configPath := filepath.Join(path, ".senpi", "hooks.json")
	if err := os.MkdirAll(filepath.Dir(configPath), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(configPath, []byte(`{"webchat":{"version":1,"enabledHooks":["credential-revoke"],"options":{"credential-revoke":{"temporaryCredentials":{"command":"credential-cli","args":["revoke-session","{sessionId}"]}}}}}`), 0o600); err != nil {
		t.Fatal(err)
	}

	response := f.create("owner", "Configured project", path)
	if response.Code != http.StatusCreated {
		t.Fatalf("create configured project: status %d, body %s", response.Code, response.Body.String())
	}
	var created cursorstore.Workspace
	for _, workspace := range f.server.cursors.ListWorkspaces() {
		if workspace.Path == path {
			created = workspace
			break
		}
	}
	if created.ID == "" {
		t.Fatal("created project was not stored")
	}
	if got := f.server.cursors.ProjectHooks(created.ID); len(got) != 1 || got[0] != "credential-revoke" {
		t.Fatalf("imported hooks before account provisioning = %v", got)
	}
	if options := f.server.cursors.ProjectHookOptions(created.ID); len(options) != 1 {
		t.Fatalf("imported options before account provisioning = %v", options)
	}
}

func TestCreateWorkspace_rejectsSymlinkWithoutProvisioning(t *testing.T) {
	f := newWorkspaceCreationFixture(t, &config.Config{MultiUser: true})
	target := filepath.Join(f.root, "unclaimed-folder")
	if err := os.Mkdir(target, 0o755); err != nil {
		t.Fatal(err)
	}
	alias := filepath.Join(f.root, "folder-alias")
	if err := os.Symlink(target, alias); err != nil {
		t.Fatal(err)
	}
	lifecycle := &projectLifecycleCallRecorder{}
	f.server.projectLifecycle = lifecycle

	response := f.create("owner", "Symlink project", alias)

	var body struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusConflict || body.Code != "path_overlap" || lifecycle.created != 0 {
		t.Fatalf("symlink create = %d %s, lifecycle calls %d; want 409 path_overlap with no provisioning", response.Code, response.Body.String(), lifecycle.created)
	}
}

func TestCreateWorkspace_rejectsMissingNestedFolderBeforeProvisioning(t *testing.T) {
	f := newWorkspaceCreationFixture(t, &config.Config{MultiUser: true})
	lifecycle := &projectLifecycleCallRecorder{}
	f.server.projectLifecycle = lifecycle
	path := filepath.Join(f.existing.Path, "not-created", "nested-project")

	response := f.create("owner", "Nested project", path)

	var body struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusConflict || body.Code != "path_overlap" || lifecycle.created != 0 {
		t.Fatalf("nested create = %d %s, lifecycle calls %d; want 409 path_overlap with no provisioning", response.Code, response.Body.String(), lifecycle.created)
	}
}

func TestProjectProvisioning_blocksChatCreationAndSessionOpen(t *testing.T) {
	fixture := newAuthzFixture(t)
	fixture.server.cfg.MultiUser = true
	if err := fixture.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioning, ""); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name, method, path, body string
	}{
		{"chat creation", http.MethodPost, "/api/workspaces/ws-matrix/chats", `{}`},
		{"session open", http.MethodPost, "/api/workspaces/ws-matrix/sessions/open", `{}`},
	} {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(test.method, test.path, strings.NewReader(test.body))
			response := serveAs(fixture.server.Handler(), fixture.tokens["owner"], request)
			var body struct {
				Code string `json:"code"`
			}
			if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if response.Code != http.StatusConflict || body.Code != "project_provisioning" {
				t.Fatalf("request = %d %s, want 409 project_provisioning", response.Code, response.Body.String())
			}
		})
	}
}

func TestProjectProvisioning_ownerCanRetryFailedSetup(t *testing.T) {
	fixture := newAuthzFixture(t)
	fixture.server.cfg.MultiUser = true
	if err := fixture.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningFailed, "ACL command failed"); err != nil {
		t.Fatal(err)
	}
	fixture.server.projectLifecycle = &projectLifecycleCallRecorder{identities: fixture.identities}

	request := httptest.NewRequest(http.MethodPost, "/api/workspaces/ws-matrix/provision", nil)
	response := serveAs(fixture.server.Handler(), fixture.tokens["owner"], request)
	var body struct {
		Status string `json:"status"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusAccepted || body.Status != "provisioning" {
		t.Fatalf("retry = %d %s, want 202 provisioning", response.Code, response.Body.String())
	}
	settings, ok := fixture.identities.ProjectSettings("ws-matrix")
	if !ok || settings.Provisioning != identity.ProjectProvisioning {
		t.Fatalf("project settings after retry = %+v, %v", settings, ok)
	}
}

func TestProjectProvisioning_restartGateUsesCurrentOpenerNotChatOwner(t *testing.T) {
	requireLinuxProjectHookSupervisor(t)
	fixture := newAuthzFixture(t)
	fixture.server.cfg.MultiUser = true
	if err := fixture.identities.SetProjectProvisioning("ws-matrix", identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	chat, err := fixture.cursors.GetChat("chat-editor")
	if err != nil {
		t.Fatal(err)
	}
	chat.EngineOwner = "engine-owner"
	if err := fixture.cursors.SaveChat(chat); err != nil {
		t.Fatal(err)
	}
	uidRange, err := identity.NewUIDRange(20000, 20100)
	if err != nil {
		t.Fatal(err)
	}
	account, err := fixture.identities.ReserveAccount(identity.AccountAllocation{
		UserID: "owner", Username: "omo-u-abcdefghij", Home: t.TempDir(),
	}, uidRange)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := fixture.identities.MarkAccountProvisioned(account); err != nil {
		t.Fatal(err)
	}
	fixture.server.supervisor = privhelper.NewFake()
	lifecycle := &projectLifecycleCallRecorder{recordOpen: true}
	fixture.server.projectLifecycle = lifecycle

	err = fixture.server.prepareProjectChatOpen(t.Context(), wsbridge.ProjectOpenRequest{
		ProjectID: "ws-matrix", ChatID: "chat-editor", UserID: "newly-added",
	})

	if !errors.Is(err, wsbridge.ErrEngineRestartRequired) || lifecycle.openedBy != "newly-added" {
		t.Fatalf("project open preflight error = %v, opener = %q", err, lifecycle.openedBy)
	}
}

type projectLifecycleCallRecorder struct {
	created    int
	identities *identity.Store
	recordOpen bool
	openedBy   string
}

func (r *projectLifecycleCallRecorder) Created(_ context.Context, workspace cursorstore.Workspace) error {
	r.created++
	if r.identities != nil {
		return r.identities.SetProjectProvisioning(workspace.ID, identity.ProjectProvisioning, "")
	}
	return nil
}

func (*projectLifecycleCallRecorder) Deleted(context.Context, cursorstore.Workspace) error {
	return nil
}
func (r *projectLifecycleCallRecorder) Retry(_ context.Context, workspace cursorstore.Workspace) error {
	if r.identities != nil {
		return r.identities.SetProjectProvisioning(workspace.ID, identity.ProjectProvisioning, "")
	}
	return nil
}
func (*projectLifecycleCallRecorder) Startup(context.Context) error { return nil }
func (r *projectLifecycleCallRecorder) BeforeOpen(_ context.Context, _ string, userID string) (bool, error) {
	if r.recordOpen {
		r.openedBy = userID
		return false, nil
	}
	return true, nil
}
func (*projectLifecycleCallRecorder) MembersChanged(string)     {}
func (*projectLifecycleCallRecorder) TeamMembersChanged(string) {}
