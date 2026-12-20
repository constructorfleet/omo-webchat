import { useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import type { Workspace } from "../workspace/workspace";
import { ModalDialog } from "../../components/ModalDialog";
import { Panel } from "../../components/Panel";
import { ProjectHooks } from "../../components/ProjectHooks";
import { NativeConfigSection } from "./NativeConfigSection";
import { OmoConfigDialog } from "../omoConfig/OmoConfigDialog";
import type { OmoConfigScope } from "../omoConfig/omoConfig";

export interface ProjectToolingDialogProps {
  readonly workspace: Workspace | null;
  readonly onClose: () => void;
  readonly onOpenProjectFiles?: (workspace: Workspace) => void;
}

/**
 * Project tooling lives with the project, not in the personal settings: the
 * workspace overflow opens this dialog for project hooks, rules, MCP, and LSP.
 */
export function ProjectToolingDialog({ workspace, onClose, onOpenProjectFiles }: ProjectToolingDialogProps) {
  const { t } = useT();
  const lastWorkspace = useRef(workspace);
  const dialogWorkspace = workspace ?? lastWorkspace.current;
  const pendingNativeConfig = useRef<OmoConfigScope | null>(null);
  const pendingProjectFiles = useRef<Workspace | null>(null);
  const [nativeConfigScope, setNativeConfigScope] = useState<OmoConfigScope | null>(null);
  useEffect(() => {
    if (workspace === null) return;
    lastWorkspace.current = workspace;
    pendingNativeConfig.current = null;
    pendingProjectFiles.current = null;
  }, [workspace]);
  const titleId = "th-project-tooling-title";
  const canManageHooks = (dialogWorkspace?.role ?? "owner") === "owner";
  const openNativeConfig = (): void => {
    if (workspace === null) return;
    pendingNativeConfig.current = { kind: "project", workspaceId: workspace.id, name: workspace.name };
    onClose();
  };
  const openProjectFiles = (): void => {
    if (workspace === null || onOpenProjectFiles === undefined) return;
    pendingProjectFiles.current = workspace;
    onClose();
  };
  const afterClose = (): void => {
    const projectFiles = pendingProjectFiles.current;
    if (projectFiles !== null) {
      pendingProjectFiles.current = null;
      onOpenProjectFiles?.(projectFiles);
      return;
    }
    const scope = pendingNativeConfig.current;
    if (scope === null) return;
    pendingNativeConfig.current = null;
    setNativeConfigScope(scope);
  };
  return (
    <>
      <ModalDialog
        open={workspace !== null}
        onClose={onClose}
        onAfterClose={afterClose}
        labelledBy={titleId}
        closeLabel={t("common.close")}
        variant="wide"
        id="th-project-tooling-dialog"
      >
        {dialogWorkspace !== null ? (
          <div className="th-project-tooling">
            <header className="th-dialog-header">
              <h2 id={titleId} className="th-dialog-title">{t("nativeConfig.projectTitle", { name: dialogWorkspace.name })}</h2>
            </header>
            <div className="th-project-tooling-body th-dialog-scroll">
              {canManageHooks ? (
                <Panel variant="raised" className="th-project-tooling-panel">
                  <ProjectHooks
                    key={dialogWorkspace.id}
                    workspaceId={dialogWorkspace.id}
                    onOpenOmoConfig={openNativeConfig}
                    {...(onOpenProjectFiles ? { onOpenProjectFiles: openProjectFiles } : {})}
                  />
                </Panel>
              ) : null}
              <Panel variant="raised" className="th-project-tooling-panel">
                <NativeConfigSection
                  active
                  onDirtyChange={() => undefined}
                  scope={{ kind: "project", wsId: dialogWorkspace.id }}
                />
              </Panel>
            </div>
          </div>
        ) : null}
      </ModalDialog>
      <OmoConfigDialog
        scope={nativeConfigScope}
        onClose={() => setNativeConfigScope(null)}
      />
    </>
  );
}
