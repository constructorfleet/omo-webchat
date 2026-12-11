import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import { fsDiff } from "./terminal";
import type { FileScope } from "./terminal";

interface FileDiffProps {
  readonly scope: FileScope;
  readonly onClose: () => void;
}

export function FileDiff({ scope, onClose }: FileDiffProps) {
  const { t } = useT();
  const [diff, setDiff] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setDiff(null);
    setError("");
    fsDiff(scope)
      .then((result) => {
        if (!cancelled) setDiff(result.isGitRepository ? result.diff : t("files.notGitRepository"));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : t("files.diffError"));
      });
    return () => {
      cancelled = true;
    };
  }, [scope, t]);

  return (
    <section className="th-files-diff" aria-label={t("files.diff")}>
      <div className="th-files-diff-head">
        <strong>{t("files.diff")}</strong>
        <button type="button" className="th-btn th-btn--ghost" onClick={onClose}>{t("common.close")}</button>
      </div>
      {error.length > 0 ? (
        <div className="th-files-status" role="alert">{error}</div>
      ) : diff === null ? (
        <div className="th-files-status">{t("wizard.loading")}</div>
      ) : (
        <pre className="th-files-diff-content">{diff || t("files.diffEmpty")}</pre>
      )}
    </section>
  );
}
