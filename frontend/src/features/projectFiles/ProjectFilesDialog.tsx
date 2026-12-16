import { useMemo, useState } from "react";
import { IconTerminal } from "../../components/icons";
import { ModalDialog } from "../../components/ModalDialog";
import type { ToastKind } from "../../components/SessionTree";
import { useT } from "../../i18n";
import { projectTerminalPath } from "../shell/shell";
import type { TerminalAccess } from "../shell/shell";
import { TerminalDialog } from "../shell/TerminalDialog";
import type { Workspace } from "../workspace/workspace";
import { FileExplorer } from "./FileExplorer";
import { projectFileSource } from "./projectFiles";
import { useDiscardGuard } from "./useDiscardGuard";

export interface ProjectFilesDialogProps {
  readonly workspace: Workspace;
  readonly readOnly: boolean;
  readonly terminal: TerminalAccess;
  readonly onClose: () => void;
  readonly notify: (msg: string, kind?: ToastKind) => void;
}

export function ProjectFilesDialog({ workspace, readOnly, terminal, onClose, notify }: ProjectFilesDialogProps) {
  const { t } = useT();
  const [terminalOpen, setTerminalOpen] = useState(false);
  const { close, dialog: discardDialog, onDirtyChange } = useDiscardGuard(onClose);
  const source = useMemo(() => projectFileSource(workspace.id, readOnly), [readOnly, workspace.id]);
  const titleId = "th-pfiles-title";

  return (
    <ModalDialog
      open
      onClose={() => void close()}
      labelledBy={titleId}
      id="th-pfiles-dialog"
      closeLabel={t("common.close")}
      variant="media"
    >
      <div className="th-pfiles">
        <header className="th-pfiles-header th-dialog-header">
          <h2 id={titleId}>{t("projectFiles.title", { project: workspace.name })}</h2>
          {readOnly ? <span className="th-pfiles-badge">{t("projectFiles.readOnly")}</span> : null}
          {terminal !== "none" ? (
            <button type="button" className="th-btn th-btn--ghost th-pfiles-terminal" onClick={() => setTerminalOpen(true)}>
              <IconTerminal size={14} />
              <span>{t("shell.openProject")}</span>
            </button>
          ) : null}
        </header>
        <FileExplorer
          source={source}
          rootPath={workspace.path}
          treeLabel={t("projectFiles.treeLabel")}
          notify={notify}
          onDirtyChange={onDirtyChange}
        />
      </div>
      {discardDialog}
      {terminalOpen ? (
        <TerminalDialog
          title={t("shell.projectTitle", { project: workspace.name })}
          path={projectTerminalPath(workspace.id)}
          root={terminal === "root"}
          onClose={() => setTerminalOpen(false)}
        />
      ) : null}
    </ModalDialog>
  );
}
