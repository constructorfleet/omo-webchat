package accounts

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func TestProjectACLSync_usersChangedAddsLaterAdminToReadyProjectsOnce(t *testing.T) {
	// Given: a project synced at startup before any admin existed
	fixture := newProjectFixture(t, false)
	lifecycle, err := NewProjectLifecycle(ProjectLifecycleConfig{
		Context: fixture.ctx, Manager: fixture.manager,
		Workspaces: func() []cursorstore.Workspace { return fixture.projects },
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := lifecycle.Startup(fixture.ctx); err != nil {
		t.Fatal(err)
	}
	if err := fixture.identities.SetProjectProvisioning(fixture.workspace.ID, identity.ProjectProvisioningReady, ""); err != nil {
		t.Fatal(err)
	}
	if err := fixture.identities.PutUser(identity.User{ID: "admin", Admin: true}); err != nil {
		t.Fatal(err)
	}

	// When: the user change is observed, twice
	lifecycle.UsersChanged()
	afterFirst := len(fixture.supervisor.Calls())
	lifecycle.UsersChanged()

	// Then: the admin gained access once and the unchanged set did no work
	if calls := fixture.supervisor.Calls()[afterFirst:]; len(calls) != 0 {
		t.Fatalf("unchanged editor set issued supervisor calls: %+v", calls)
	}
}

func TestProjectACLSync_membershipChangesRestartLostAndGrantsGainedAccess(t *testing.T) {
	fixture := newProjectFixture(t, false)
	var lostRestarts []string
	lifecycle, err := NewProjectLifecycle(ProjectLifecycleConfig{
		Context: fixture.ctx, Manager: fixture.manager,
		Workspaces: func() []cursorstore.Workspace { return fixture.projects },
		RestartLost: func(_ context.Context, userID string) error {
			lostRestarts = append(lostRestarts, userID)
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := lifecycle.Startup(fixture.ctx); err != nil {
		t.Fatal(err)
	}
	if err := fixture.identities.PutUser(identity.User{ID: "editor"}); err != nil {
		t.Fatal(err)
	}
	if err := fixture.identities.PutGrant(identity.Grant{ProjectID: fixture.workspace.ID, Principal: "user:editor", Role: identity.RoleEditor}); err != nil {
		t.Fatal(err)
	}
	lifecycle.MembersChanged(fixture.workspace.ID)

	if err := fixture.identities.PutUser(identity.User{ID: "team-editor"}); err != nil {
		t.Fatal(err)
	}
	if err := fixture.identities.PutTeam(identity.Team{
		ID: "team", Name: "Team", OwnerID: "owner", Members: map[string]identity.TeamRole{"team-editor": identity.TeamMember},
	}); err != nil {
		t.Fatal(err)
	}
	if err := fixture.identities.PutGrant(identity.Grant{ProjectID: fixture.workspace.ID, Principal: "team:team", Role: identity.RoleEditor}); err != nil {
		t.Fatal(err)
	}
	beforeTeamChange := len(fixture.supervisor.Calls())
	lifecycle.TeamMembersChanged("team")
	teamGroups := make([]string, 0, 2)
	for _, call := range fixture.supervisor.Calls()[beforeTeamChange:] {
		if call.Op == privproto.OpSetGroupMembers {
			var args privproto.SetGroupMembersArgs
			if err := json.Unmarshal(call.Args, &args); err != nil {
				t.Fatal(err)
			}
			teamGroups = append(teamGroups, args.Group)
		}
	}
	if want := []string{"omo-t-" + nameHash("team"), "omo-p-" + nameHash(fixture.workspace.ID)}; !reflect.DeepEqual(teamGroups, want) {
		t.Fatalf("team change group order = %v, want %v", teamGroups, want)
	}
	if err := fixture.identities.DeleteGrant(fixture.workspace.ID, "user:editor"); err != nil {
		t.Fatal(err)
	}
	if err := fixture.identities.DeleteGrant(fixture.workspace.ID, "team:team"); err != nil {
		t.Fatal(err)
	}
	lifecycle.MembersChanged(fixture.workspace.ID)
	if !reflect.DeepEqual(lostRestarts, []string{"editor", "team-editor"}) {
		t.Fatalf("lost access restarts = %v, want [editor team-editor]", lostRestarts)
	}
	editor, ok := fixture.identities.Account("editor")
	if !ok {
		t.Fatal("editor account was not provisioned")
	}
	teamEditor, ok := fixture.identities.Account("team-editor")
	if !ok {
		t.Fatal("team editor account was not provisioned")
	}
	var projectACL *privproto.ApplyACLArgs
	for _, call := range fixture.supervisor.Calls() {
		if call.Op != privproto.OpApplyACL {
			continue
		}
		var args privproto.ApplyACLArgs
		if err := json.Unmarshal(call.Args, &args); err != nil {
			t.Fatal(err)
		}
		if args.Path == fixture.workspace.Path {
			projectACL = &args
		}
	}
	if projectACL == nil {
		t.Fatal("project ACL was not applied after membership removal")
	}
	for _, entry := range projectACL.Entries {
		if entry.Kind == privproto.ACLUser && entry.ID != nil &&
			(*entry.ID == editor.UID || *entry.ID == teamEditor.UID) {
			t.Fatalf("removed member still has a direct project ACL: %+v", entry)
		}
	}
}

func TestProjectACLSync_newMemberGetsProjectACLWithoutRestart(t *testing.T) {
	fixture := newProjectFixture(t, false)
	awaitProjectReady(t, fixture)
	lifecycle, err := NewProjectLifecycle(ProjectLifecycleConfig{
		Context: fixture.ctx, Manager: fixture.manager,
		Workspaces: func() []cursorstore.Workspace { return fixture.projects },
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := lifecycle.Startup(fixture.ctx); err != nil {
		t.Fatal(err)
	}
	if err := fixture.identities.PutUser(identity.User{ID: "editor"}); err != nil {
		t.Fatal(err)
	}
	if err := fixture.identities.PutGrant(identity.Grant{
		ProjectID: fixture.workspace.ID, Principal: "user:editor", Role: identity.RoleEditor,
	}); err != nil {
		t.Fatal(err)
	}

	lifecycle.MembersChanged(fixture.workspace.ID)
	account, ok := fixture.identities.Account("editor")
	if !ok {
		t.Fatal("new member account was not provisioned")
	}
	var projectACL *privproto.ApplyACLArgs
	for _, call := range fixture.supervisor.Calls() {
		if call.Op != privproto.OpApplyACL {
			continue
		}
		var args privproto.ApplyACLArgs
		if err := json.Unmarshal(call.Args, &args); err != nil {
			t.Fatal(err)
		}
		if args.Path == fixture.workspace.Path {
			projectACL = &args
		}
	}
	if projectACL == nil {
		t.Fatal("project ACL was not applied for the new member")
	}
	for _, entry := range projectACL.Entries {
		if entry.Kind == privproto.ACLUser && entry.ID != nil && *entry.ID == account.UID && entry.Perms == "rwx" {
			return
		}
	}
	t.Fatalf("project ACL does not grant the new member UID %d: %+v", account.UID, projectACL.Entries)
}

func TestProjectACLSync_deletingProjectDoesNotRestartRemainingWorkspaceSessions(t *testing.T) {
	fixture := newProjectFixture(t, false)
	awaitProjectReady(t, fixture)
	var restarts []string
	lifecycle, err := NewProjectLifecycle(ProjectLifecycleConfig{
		Context: fixture.ctx, Manager: fixture.manager,
		Workspaces: func() []cursorstore.Workspace { return fixture.projects },
		RestartLost: func(_ context.Context, userID string) error {
			restarts = append(restarts, userID)
			return nil
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := lifecycle.Startup(fixture.ctx); err != nil {
		t.Fatal(err)
	}

	if err := lifecycle.Deleted(fixture.ctx, fixture.workspace); err != nil {
		t.Fatal(err)
	}

	if len(restarts) != 0 {
		t.Fatalf("deleting one project restarted user engines %v", restarts)
	}
	owner, ok := fixture.identities.Account("owner")
	if !ok {
		t.Fatal("owner account was not provisioned")
	}
	var retainedACL *privproto.ApplyACLArgs
	for _, call := range fixture.supervisor.Calls() {
		if call.Op != privproto.OpApplyACL {
			continue
		}
		var args privproto.ApplyACLArgs
		if err := json.Unmarshal(call.Args, &args); err != nil {
			t.Fatal(err)
		}
		if args.Path == fixture.workspace.Path {
			retainedACL = &args
		}
	}
	if retainedACL == nil {
		t.Fatal("project ACL was not removed during deletion")
	}
	for _, entry := range retainedACL.Entries {
		if entry.Kind == privproto.ACLUser && entry.ID != nil && *entry.ID == owner.UID {
			t.Fatalf("deleted project ACL still names owner UID %d", owner.UID)
		}
	}
}
