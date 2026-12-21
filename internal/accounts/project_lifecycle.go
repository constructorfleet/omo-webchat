package accounts

import (
	"context"
	"fmt"
	"sort"
	"sync"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/identity"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

type ProjectLifecycleConfig struct {
	Context     context.Context
	Manager     *Manager
	Workspaces  func() []cursorstore.Workspace
	RestartLost func(context.Context, string) error
}

type ProjectLifecycle struct {
	cfg ProjectLifecycleConfig

	mu          sync.Mutex
	members     map[string]map[string]struct{}
	teamMembers map[string]map[string]struct{}
	// cloning holds in-flight clones; they run outside mu because they can take minutes.
	cloning map[string]context.CancelFunc
}

func NewProjectLifecycle(cfg ProjectLifecycleConfig) (*ProjectLifecycle, error) {
	if cfg.Context == nil || cfg.Manager == nil || cfg.Workspaces == nil {
		return nil, ErrConfig
	}
	return &ProjectLifecycle{
		cfg: cfg, members: make(map[string]map[string]struct{}),
		teamMembers: make(map[string]map[string]struct{}), cloning: make(map[string]context.CancelFunc),
	}, nil
}

func (l *ProjectLifecycle) Created(_ context.Context, workspace cursorstore.Workspace) error {
	if err := l.cfg.Manager.identities.SetProjectProvisioning(workspace.ID, identity.ProjectProvisioning, ""); err != nil {
		return err
	}
	go l.provision(workspace)
	return nil
}

func (l *ProjectLifecycle) Retry(_ context.Context, workspace cursorstore.Workspace) error {
	if err := l.cfg.Manager.identities.SetProjectProvisioning(workspace.ID, identity.ProjectProvisioning, ""); err != nil {
		return err
	}
	go l.provision(workspace)
	return nil
}

func (l *ProjectLifecycle) provision(workspace cursorstore.Workspace) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if _, exists := l.workspace(workspace.ID); !exists {
		return
	}
	if _, busy := l.cloning[workspace.ID]; busy {
		return
	}
	err := l.syncProject(l.cfg.Context, workspace, false)
	if err == nil && l.cfg.Manager.clonePending(workspace.ID) {
		err = l.cloneUnlocked(workspace)
		if _, exists := l.workspace(workspace.ID); !exists {
			return
		}
		if err == nil {
			err = l.syncProject(l.cfg.Context, workspace, false)
		}
		if err == nil {
			err = l.cfg.Manager.ClearPendingClone(workspace.ID)
		}
	}
	l.reportProvisioning(workspace.ID, err)
}

// cloneUnlocked releases mu around the clone; the caller holds mu on entry and exit.
func (l *ProjectLifecycle) cloneUnlocked(workspace cursorstore.Workspace) error {
	ctx, cancel := context.WithCancel(l.cfg.Context)
	defer cancel()
	l.cloning[workspace.ID] = cancel
	l.mu.Unlock()
	err := l.cfg.Manager.CloneProject(ctx, workspace)
	l.mu.Lock()
	delete(l.cloning, workspace.ID)
	return err
}

func (l *ProjectLifecycle) reportProvisioning(workspaceID string, err error) {
	if err != nil {
		if statusErr := l.cfg.Manager.identities.SetProjectProvisioning(workspaceID, identity.ProjectProvisioningFailed, err.Error()); statusErr != nil {
			l.cfg.Manager.logger.Error("persisting failed project provisioning", "workspace_id", workspaceID, "err", statusErr)
		}
		return
	}
	if err := l.cfg.Manager.identities.SetProjectProvisioning(workspaceID, identity.ProjectProvisioningReady, ""); err != nil {
		l.cfg.Manager.logger.Error("persisting ready project provisioning", "workspace_id", workspaceID, "err", err)
	}
}

func (l *ProjectLifecycle) Startup(ctx context.Context) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, workspace := range l.cfg.Workspaces() {
		settings, _ := l.cfg.Manager.identities.ProjectSettings(workspace.ID)
		wasReady := settings.Provisioning == identity.ProjectProvisioningReady
		if err := l.cfg.Manager.identities.SetProjectProvisioning(workspace.ID, identity.ProjectProvisioning, ""); err != nil {
			return err
		}
		// Startup restores groups, members and top-level ACLs only. The ACLs a
		// ready project carries persist on disk, and walking every tree here
		// would make startup as slow as the largest project and let one timeout
		// lock its users out.
		if err := l.syncProject(ctx, workspace, true); err != nil {
			if statusErr := l.cfg.Manager.identities.SetProjectProvisioning(workspace.ID, identity.ProjectProvisioningFailed, err.Error()); statusErr != nil {
				return statusErr
			}
			continue
		}
		if !wasReady || l.cfg.Manager.clonePending(workspace.ID) {
			// The full tree walk and any pending clone run after Startup
			// releases mu, so startup never waits on either.
			go l.provision(workspace)
			continue
		}
		if err := l.cfg.Manager.identities.SetProjectProvisioning(workspace.ID, identity.ProjectProvisioningReady, ""); err != nil {
			return err
		}
	}
	for _, group := range l.cfg.Manager.identities.AccountGroups() {
		if group.Kind == identity.TeamAccountGroup {
			if err := l.syncTeam(ctx, group.ResourceID, true); err != nil {
				l.cfg.Manager.logger.Error("re-materializing team group members", "team_id", group.ResourceID, "err", err)
			}
		}
	}
	for _, group := range l.cfg.Manager.identities.DeletedAccountGroups() {
		if err := l.cfg.Manager.supervisor.DeleteGroup(ctx, privproto.DeleteGroupArgs{Name: group.Name}); err != nil {
			l.cfg.Manager.logger.Error("removing deleted account group", "group", group.Name, "err", err)
		}
	}
	return nil
}

func (l *ProjectLifecycle) Deleted(ctx context.Context, workspace cursorstore.Workspace) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if cancel, cloning := l.cloning[workspace.ID]; cloning {
		cancel()
	}
	err := l.cfg.Manager.DeleteProject(ctx, workspace, nil)
	delete(l.members, workspace.ID)
	return err
}

func (l *ProjectLifecycle) MembersChanged(projectID string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	workspace, ok := l.workspace(projectID)
	if !ok {
		return
	}
	settings, exists := l.cfg.Manager.identities.ProjectSettings(projectID)
	if !exists || settings.Provisioning != identity.ProjectProvisioningReady {
		return
	}
	if err := l.syncProject(l.cfg.Context, workspace, false); err != nil {
		l.cfg.Manager.logger.Error("synchronizing project access", "workspace_id", projectID, "err", err)
	}
}

// UsersChanged re-synchronizes every ready project whose editor set no longer
// matches its group: user creation, admin promotion, and disabling change
// implicit roles without any grant or team mutation.
func (l *ProjectLifecycle) UsersChanged() {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, workspace := range l.cfg.Workspaces() {
		settings, exists := l.cfg.Manager.identities.ProjectSettings(workspace.ID)
		if !exists || settings.Provisioning != identity.ProjectProvisioningReady || l.membersCurrent(workspace.ID) {
			continue
		}
		if err := l.syncProject(l.cfg.Context, workspace, false); err != nil {
			l.cfg.Manager.logger.Error("synchronizing project access after user change", "workspace_id", workspace.ID, "err", err)
		}
	}
}

func (l *ProjectLifecycle) membersCurrent(projectID string) bool {
	prior := l.members[projectID]
	count := 0
	for _, userID := range l.cfg.Manager.identities.ProjectEditorUsers(projectID) {
		if userID == "local" {
			continue
		}
		if _, ok := prior[userID]; !ok {
			return false
		}
		count++
	}
	return count == len(prior)
}

func (l *ProjectLifecycle) syncProjectFromCurrent(ctx context.Context, projectID string) {
	workspace, ok := l.workspace(projectID)
	if !ok {
		return
	}
	settings, exists := l.cfg.Manager.identities.ProjectSettings(projectID)
	if !exists || settings.Provisioning != identity.ProjectProvisioningReady {
		return
	}
	if err := l.syncProject(ctx, workspace, false); err != nil {
		l.cfg.Manager.logger.Error("synchronizing team project access", "workspace_id", projectID, "err", err)
	}
}

func (l *ProjectLifecycle) syncProject(ctx context.Context, workspace cursorstore.Workspace, startup bool) error {
	users, err := l.cfg.Manager.SyncProject(ctx, workspace, l.cfg.Workspaces(), !startup)
	if err != nil {
		return err
	}
	current := make(map[string]struct{}, len(users))
	for _, userID := range users {
		if userID != "local" {
			current[userID] = struct{}{}
		}
	}
	prior := l.members[workspace.ID]
	lostUsers := make([]string, 0, len(prior))
	for userID := range prior {
		lostUsers = append(lostUsers, userID)
	}
	sort.Strings(lostUsers)
	for _, userID := range lostUsers {
		if _, retained := current[userID]; retained {
			continue
		}
		if !startup && l.cfg.RestartLost != nil {
			if err := l.cfg.RestartLost(ctx, userID); err != nil {
				return fmt.Errorf("restart engine after project access loss for %s: %w", userID, err)
			}
		}
	}
	l.members[workspace.ID] = current
	return nil
}

func (l *ProjectLifecycle) workspace(projectID string) (cursorstore.Workspace, bool) {
	for _, workspace := range l.cfg.Workspaces() {
		if workspace.ID == projectID {
			return workspace, true
		}
	}
	return cursorstore.Workspace{}, false
}
