import { useT } from "../../i18n";
import type { Workspace } from "../workspace/workspace";
import { ModalDialog } from "../../components/ModalDialog";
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
    <ModalDialog open onClose={onClose} id="th-project-tooling-dialog" labelledBy={titleId} closeLabel={t("common.close")}>
      <div className="th-project-tooling">
        <header className="th-project-tooling-head">
          <h2 id={titleId}>{t("nativeConfig.projectTitle", { name: workspace.name })}</h2>
          <p className="th-admin-help">{t("nativeConfig.projectHelp")}</p>
        </header>
        <NativeConfigSection
          active
          onDirtyChange={() => undefined}
          scope={{ kind: "project", wsId: workspace.id }}
        />
      </div>
    </ModalDialog>
  );
}
