package accounts

import (
	"context"
	"os"

	"github.com/DevNewbie1826/omo-webchat/internal/cursorstore"
	"github.com/DevNewbie1826/omo-webchat/internal/privproto"
)

func (m *Manager) reserveProjectRuntime(ctx context.Context, workspace cursorstore.Workspace) error {
	// A pending clone requires an empty destination. No chat is admitted until
	// provisioning is ready; the post-clone sync reserves its namespace. The
	// supervisor still excludes reserved paths from every replay meanwhile.
	if m.clonePending(workspace.ID) {
		root, err := os.OpenRoot(workspace.Path)
		if err != nil {
			return err
		}
		defer root.Close()
		empty, err := folderEmpty(root, ".")
		if err != nil {
			return err
		}
		if empty {
			return nil
		}
	}
	_, err := m.supervisor.ProvisionRuntime(ctx, privproto.ProvisionRuntimeArgs{Path: workspace.Path})
	if err != nil {
		return provisioningError("reserve project runtime "+workspace.ID, err)
	}
	return nil
}
