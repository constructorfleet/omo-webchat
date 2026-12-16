import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { apiJson } from "../lib/api";

interface HookSetting {
  readonly id: string;
  readonly enabled: boolean;
}

export function ProjectHooks({ workspaceId }: { readonly workspaceId: string }) {
  const { t } = useT();
  const path = `/api/workspaces/${encodeURIComponent(workspaceId)}/hooks`;
  const [hooks, setHooks] = useState<readonly HookSetting[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void apiJson<readonly HookSetting[]>(path, { signal }).then(
      settings => { if (!signal.aborted) setHooks(settings); },
      () => { if (!signal.aborted) setFailed(true); },
    );
    return () => controller.abort();
  }, [path]);

  async function toggle(body: HookSetting) {
    setBusy(true);
    setFailed(false);
    try {
      setHooks(await apiJson<readonly HookSetting[]>(path, { method: "PATCH", body }));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="th-project-share-section" aria-labelledby="th-project-hooks">
      <h3 id="th-project-hooks">{t("projects.hooks.title")}</h3>
      {hooks.map(({ id, enabled }) => (
        <label key={id} className="th-project-share-toggle">
          <input type="checkbox" role="switch" checked={enabled} disabled={busy}
            onChange={event => void toggle({ id, enabled: event.currentTarget.checked })} />
          <span className="th-hook-label">
            {t(`projects.hooks.${id}`)}
            <small>{t(`projects.hooks.${id}.description`)}</small>
          </span>
        </label>
      ))}
      {failed && <p className="th-alert th-alert--error" role="alert">{t("projects.hooks.error")}</p>}
    </section>
  );
}
