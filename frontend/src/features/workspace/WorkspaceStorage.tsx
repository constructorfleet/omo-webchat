import { useEffect, useState } from "react";
import type { Workspace } from "./workspace";
import { ModalDialog } from "../../components/ModalDialog";
import { useT } from "../../i18n";
import { StorageUsagePanel } from "../storage/StorageUsagePanel";
import type { StoragePanelState } from "../storage/StorageUsagePanel";
import { getWorkspaceStorage } from "../system/system";

export interface WorkspaceStorageProps {
  readonly workspace: Pick<Workspace, "id" | "name"> | null;
  readonly onClose: () => void;
}

export function WorkspaceStorage({ workspace, onClose }: WorkspaceStorageProps) {
  const { t } = useT();
  const [displayWorkspace, setDisplayWorkspace] = useState(workspace);
  const [state, setState] = useState<StoragePanelState>({ kind: "loading" });
  const workspaceId = workspace?.id;

  useEffect(() => {
    if (workspace === null) return;
    setDisplayWorkspace(workspace);
  }, [workspace]);

  useEffect(() => {
    if (workspaceId === undefined) return;
    let cancelled = false;
    const controller = new AbortController();
    setState({ kind: "loading" });
    void getWorkspaceStorage(workspaceId, controller.signal)
      .then((usage) => {
        if (!cancelled) setState({ kind: "loaded", usage });
      })
      .catch((_error: unknown) => {
        if (!cancelled) setState({ kind: "error" });
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [workspaceId]);

  const titleId = displayWorkspace === null ? undefined : "th-workspace-storage-title";
  const idBase = "th-workspace-storage-summary";

  return (
    <ModalDialog
      open={workspace !== null}
      id="th-workspace-storage-dialog"
      onClose={onClose}
      {...(titleId === undefined ? {} : { labelledBy: titleId })}
      closeLabel={t("common.close")}
    >
      {displayWorkspace === null ? null : (
        <div className="th-stats">
          <h2 className="th-stats-title" id={titleId}>
            {t("stats.storage.workspaceTitle", { name: displayWorkspace.name })}
          </h2>
          <StorageUsagePanel idBase={idBase} state={state} />
        </div>
      )}
    </ModalDialog>
  );
}
