import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../../i18n";
import { listSshKeys } from "../sshKeys/sshKeys";
import type { SshKey } from "../sshKeys/sshKeys";
import { ToolAuthCard } from "./ToolAuthCard";
import { toolAuthErrorMessage } from "./toolAuthError";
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
  const generationRef = useRef(0);
  const dirtyRef = useRef(new Set<string>());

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
    void Promise.all([
      listToolAuth(controller.signal),
      listSshKeys(controller.signal),
    ]).then(([catalog, keys]) => {
      if (generationRef.current !== generation) return;
      setTools(catalog);
      setSshKeys(keys);
    }).catch((caught: unknown) => {
      if (controller.signal.aborted || generationRef.current !== generation) return;
      setError(toolAuthErrorMessage(caught, t));
    }).finally(() => {
      if (generationRef.current === generation) setLoading(false);
    });
    return () => {
      controller.abort();
      if (generationRef.current === generation) generationRef.current += 1;
    };
  }, [active, onDirtyChange, t]);

  return (
    <section className="th-admin-section th-tool-auth" aria-labelledby="th-tool-auth-title">
      <div className="th-admin-section-head">
        <h3 id="th-tool-auth-title">{t("toolAuth.title")}</h3>
        <p className="th-admin-description">{t("toolAuth.description")}</p>
      </div>
      {error !== "" ? <p className="th-alert th-alert--error">{error}</p> : null}
      {loading ? <p className="th-admin-status">{t("toolAuth.loading")}</p> : null}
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
