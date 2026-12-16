import { useEffect, useMemo, useState } from "react";
import { IconAlert } from "../../components/icons";
import { LoadingStatus } from "../../components/LoadingStatus";
import { ModalDialog } from "../../components/ModalDialog";
import { useT } from "../../i18n";
import { FileExplorer } from "../projectFiles/FileExplorer";
import { formatSize } from "../projectFiles/projectFiles";
import { useDiscardGuard } from "../projectFiles/useDiscardGuard";
import { useFileNotice } from "../projectFiles/useFileNotice";
import { fetchHomeUsage, homeFileSource } from "./homeFiles";
import type { HomeUsage } from "./homeFiles";
import "../../styles/home-files.css";

export interface HomeFilesDialogProps {
  readonly onClose: () => void;
}

type UsageState =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly usage: HomeUsage }
  | { readonly status: "error"; readonly message: string };

export function HomeFilesDialog({ onClose }: HomeFilesDialogProps) {
  const { t } = useT();
  const { notify, notice } = useFileNotice();
  const { close, dialog: discardDialog, onDirtyChange } = useDiscardGuard(onClose);
  const [reveal, setReveal] = useState(false);
  const [usageOpen, setUsageOpen] = useState(false);
  const source = useMemo(() => homeFileSource(reveal), [reveal]);
  const titleId = "th-hfiles-title";

  return (
    <ModalDialog
      open
      onClose={() => void close()}
      labelledBy={titleId}
      id="th-hfiles-dialog"
      closeLabel={t("common.close")}
      variant="media"
    >
      <div className="th-pfiles">
        <header className="th-pfiles-header th-hfiles-header th-dialog-header">
          <h2 id={titleId}>{t("homeFiles.title")}</h2>
          <label className="th-hfiles-reveal">
            <input type="checkbox" checked={reveal} onChange={(event) => setReveal(event.currentTarget.checked)} />
            <span>{t("homeFiles.reveal")}</span>
          </label>
          <button type="button" className="th-btn th-btn--ghost" aria-expanded={usageOpen} onClick={() => setUsageOpen((open) => !open)}>
            {t("homeFiles.usage")}
          </button>
        </header>
        {reveal ? <p className="th-hfiles-warning" role="note">{t("homeFiles.revealWarning")}</p> : null}
        {usageOpen ? <HomeUsagePanel reveal={reveal} /> : null}
        {notice}
        <FileExplorer source={source} rootPath="" treeLabel={t("homeFiles.treeLabel")} notify={notify} onDirtyChange={onDirtyChange} />
      </div>
      {discardDialog}
    </ModalDialog>
  );
}

function HomeUsagePanel({ reveal }: { readonly reveal: boolean }) {
  const { t } = useT();
  const [state, setState] = useState<UsageState>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    fetchHomeUsage(reveal).then(
      (usage) => {
        if (!cancelled) setState({ status: "loaded", usage });
      },
      (error: unknown) => {
        if (!cancelled) setState({ status: "error", message: error instanceof Error ? error.message : t("homeFiles.usageError") });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [reveal, t]);

  switch (state.status) {
    case "loading":
      return <LoadingStatus className="th-hfiles-usage">{t("homeFiles.usageLoading")}</LoadingStatus>;
    case "error":
      return (
        <p className="th-hfiles-usage th-alert th-alert--error" role="alert">
          <IconAlert size={15} />
          <span>{state.message}</span>
        </p>
      );
    case "loaded": {
      const { usage } = state;
      return (
        <section className="th-hfiles-usage" aria-label={t("homeFiles.usage")}>
          <p className="th-hfiles-total">
            {t("homeFiles.total", { size: formatSize(usage.totalBytes), files: usage.files })}
            {usage.truncated ? ` ${t("homeFiles.truncated")}` : ""}
          </p>
          {usage.largest.length === 0 ? (
            <p className="th-hfiles-empty">{t("homeFiles.noFiles")}</p>
          ) : (
            <ol className="th-hfiles-largest" aria-label={t("homeFiles.largest")}>
              {usage.largest.map((file) => (
                <li key={file.path}>
                  <span className="th-hfiles-largest-path" title={file.path}>{file.path}</span>
                  <span className="th-hfiles-largest-size">{formatSize(file.size)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      );
    }
  }
}
