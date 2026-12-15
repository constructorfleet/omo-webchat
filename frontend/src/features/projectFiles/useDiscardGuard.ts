import { useCallback, useRef } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { useT } from "../../i18n";

/** Closing a file dialog asks before dropping unsaved edits. */
export function useDiscardGuard(onClose: () => void) {
  const { t } = useT();
  const { confirm, dialog } = useConfirm(t);
  const dirtyRef = useRef(false);
  const onDirtyChange = useCallback((dirty: boolean): void => {
    dirtyRef.current = dirty;
  }, []);
  const close = async (): Promise<void> => {
    if (dirtyRef.current && !(await confirm({
      title: t("editor.unsaved"),
      message: t("editor.discardConfirm"),
      confirmLabel: t("editor.discard"),
      cancelLabel: t("common.cancel"),
      danger: true,
    }))) return;
    onClose();
  };
  return { close, dialog, onDirtyChange };
}
