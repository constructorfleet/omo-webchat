import type { RefObject } from "react";
import { useT } from "../../i18n";
import type { FileScope } from "./terminal";
import { IconPanel, IconX } from "../../components/icons";

interface FileBrowserHeaderProps {
  readonly path: string;
  readonly scope?: FileScope;
  readonly closeButtonRef: RefObject<HTMLButtonElement>;
  readonly onClose: () => void;
  readonly onOpenDiff: () => void;
  readonly expanded: boolean;
  readonly onToggleExpand: () => void;
}

export function FileBrowserHeader({ path, scope, closeButtonRef, onClose, onOpenDiff, expanded, onToggleExpand }: FileBrowserHeaderProps) {
  const { t } = useT();
  const rootLabel = scope?.agentId
    ? t("files.agentPath", { id: scope.agentId })
    : scope?.rootLabel ?? path;
  const displayPath = path === "." || !scope?.rootLabel ? rootLabel : `${rootLabel}/${path}`;

  return (
    <div className="th-files-head">
      <span className="th-files-title">{t("files.title")}</span>
      <span className="th-files-path" title={displayPath}>{displayPath}</span>
      {scope ? (
        <button type="button" className="th-btn th-btn--ghost th-files-diff-toggle" onClick={onOpenDiff}>
          {t("files.diff")}
        </button>
      ) : null}
      <button
        type="button"
        className="th-btn-icon"
        aria-pressed={expanded}
        title={expanded ? t("files.collapse") : t("files.expand")}
        aria-label={expanded ? t("files.collapse") : t("files.expand")}
        onClick={onToggleExpand}
      >
        <IconPanel size={14} />
      </button>
      <button ref={closeButtonRef} type="button" className="th-btn-icon" title={t("files.close")} aria-label={t("files.close")} onClick={onClose}>
        <IconX size={14} />
      </button>
    </div>
  );
}
