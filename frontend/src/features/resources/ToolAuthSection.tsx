import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { LoadingStatus } from "../../components/LoadingStatus";
import { listSshKeys } from "../sshKeys/sshKeys";
import type { SshKey } from "../sshKeys/sshKeys";
import { ToolAuthCard } from "./ToolAuthCard";
import { listToolAuth } from "./toolAuthCatalog";
import type { ToolAuthState, ToolAuthTool } from "./toolAuthCatalog";

export interface ToolAuthSectionProps {
  readonly active: boolean;
  readonly onDirtyChange: (dirty: boolean) => void;
}

export function ToolAuthSection({ active, onDirtyChange }: ToolAuthSectionProps) {
  const { t } = useT();
  const [tools, setTools] = useState<readonly ToolAuthTool[]>([]);
  const [sshKeys, setSshKeys] = useState<readonly SshKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const generationRef = useRef(0);
  const dirtyRef = useRef(new Set<string>());
  const [reloadVersion, setReloadVersion] = useState(0);

  const reportDirty = useCallback((key: string, dirty: boolean) => {
    if (dirty) dirtyRef.current.add(key);
    else dirtyRef.current.delete(key);
    onDirtyChange(dirtyRef.current.size > 0);
  }, [onDirtyChange]);

  const updateState = useCallback((state: ToolAuthState) => {
    setTools((current) => current.map((tool) =>
      tool.descriptor.id === state.tool ? { ...tool, state } : tool));
  }, []);

  useEffect(() => {
    if (!active) {
      generationRef.current += 1;
      setTools([]);
      setSshKeys([]);
      setError("");
      setLoadFailed(false);
      setLoading(false);
      dirtyRef.current.clear();
      onDirtyChange(false);
      return;
    }
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setLoadFailed(false);
    void Promise.all([
      listToolAuth(controller.signal),
      listSshKeys(controller.signal),
    ]).then(([catalog, keys]) => {
      if (generationRef.current !== generation) return;
      setTools(catalog);
      setSshKeys(keys);
      setLoadFailed(false);
      setError("");
    }).catch(() => {
      if (controller.signal.aborted || generationRef.current !== generation) return;
      setLoadFailed(true);
      setError(t("toolAuth.error.genericLoad"));
    }).finally(() => {
      if (generationRef.current === generation) setLoading(false);
    });
    return () => {
      controller.abort();
      if (generationRef.current === generation) generationRef.current += 1;
    };
  }, [active, onDirtyChange, reloadVersion, t]);

  return (
    <section className="th-admin-section th-tool-auth" aria-labelledby="th-tool-auth-title" aria-busy={loading}>
      <div className="th-admin-section-head">
        <h3 id="th-tool-auth-title">{t("toolAuth.title")}</h3>
        <p className="th-admin-description">{t("toolAuth.description")}</p>
      </div>
      {error !== "" ? (
        <div className="th-alert th-alert--error" role="alert">
          <span>{error}</span>
          {loadFailed ? (
            <button className="th-btn th-btn--ghost" type="button" onClick={() => setReloadVersion((version) => version + 1)}>
              {t("toolAuth.retry")}
            </button>
          ) : null}
        </div>
      ) : null}
      {loading ? <LoadingStatus className="th-admin-status">{t("toolAuth.loading")}</LoadingStatus> : null}
      {!loading && error === "" && tools.length === 0 ? (
        <p className="th-admin-empty">{t("toolAuth.empty")}</p>
      ) : null}
      <div className="th-tool-auth-list">
        {tools.map((tool) => (
          <ToolAuthCard
            key={tool.descriptor.id}
            tool={tool}
            sshKeys={sshKeys}
            onState={updateState}
            onDirty={(method, dirty) => reportDirty(
              `${tool.descriptor.id}:${method}`, dirty,
            )}
          />
        ))}
      </div>
    </section>
  );
}
