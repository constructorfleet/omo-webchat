import { useT } from "../../i18n";
import type { Workspace } from "../workspace/workspace";
import { ModalDialog } from "../../components/ModalDialog";
import { Panel } from "../../components/Panel";
import { NativeConfigSection } from "./NativeConfigSection";

export interface ProjectToolingDialogProps {
  readonly workspace: Workspace | null;
  readonly onClose: () => void;
}

/**
 * Project tooling lives with the project, not in the personal settings: the
 * workspace overflow opens this dialog for the project's own MCP and LSP files.
 */
export function ProjectToolingDialog({ workspace, onClose }: ProjectToolingDialogProps) {
  const { t } = useT();
  if (workspace === null) return null;
  const titleId = "th-project-tooling-title";
  return (
    <ModalDialog open onClose={onClose} labelledBy={titleId} closeLabel={t("common.close")} variant="wide" id="th-project-tooling-dialog">
      <div className="th-project-tooling">
        <header className="th-dialog-header">
          <h2 id={titleId} className="th-dialog-title">{t("nativeConfig.projectTitle", { name: workspace.name })}</h2>
        </header>
        <div className="th-project-tooling-body th-dialog-scroll">
          <Panel variant="raised" className="th-project-tooling-panel">
            <NativeConfigSection
              active
              onDirtyChange={() => undefined}
              scope={{ kind: "project", wsId: workspace.id }}
            />
          </Panel>
        </div>
      </div>
    </ModalDialog>
  );
}
