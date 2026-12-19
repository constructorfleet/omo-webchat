import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { ModalDialog } from "../../components/ModalDialog";
import { StorageUsagePanel } from "./StorageUsagePanel";
import type { StoragePanelState } from "./StorageUsagePanel";
import { getUserStorage } from "../system/system";

export interface UserStorageModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function UserStorageModal({ open, onClose }: UserStorageModalProps) {
  const { t } = useT();
  const [state, setState] = useState<StoragePanelState>({ kind: "loading" });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const controller = new AbortController();
    setState({ kind: "loading" });
    void getUserStorage(controller.signal)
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
  }, [open]);

  return (
    <ModalDialog
      open={open}
      id="th-user-storage-dialog"
      onClose={onClose}
      labelledBy="th-user-storage-title"
      closeLabel={t("common.close")}
    >
      <div className="th-stats">
        <h2 className="th-stats-title" id="th-user-storage-title">
          {t("stats.storage.userTitle")}
        </h2>
        <StorageUsagePanel idBase="th-user-storage-summary" state={state} />
      </div>
    </ModalDialog>
  );
}
