import { useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { useT } from "../../i18n";
import type { SshKey } from "../sshKeys/sshKeys";
import { ToolAuthMethodForm } from "./ToolAuthMethodForm";
import { toolAuthErrorMessage } from "./toolAuthError";
import { removeToolAuth } from "./toolAuthCatalog";
import type {
  ToolAuthIdentity,
  ToolAuthState,
  ToolAuthTool,
} from "./toolAuthCatalog";

interface ToolAuthCardProps {
  readonly tool: ToolAuthTool;
  readonly sshKeys: readonly SshKey[];
  readonly onState: (state: ToolAuthState) => void;
  readonly onDirty: (method: string, dirty: boolean) => void;
}

function identitySummary(identity: ToolAuthIdentity): string {
  const preferred = ["identity", "profile", "host", "user", "project"];
  const values = preferred.flatMap((key) => {
    const value = identity.attributes[key];
    return value === undefined || value === "" ? [] : [value];
  });
  return values.length === 0 ? identity.key : [...new Set(values)].join(" · ");
}

export function ToolAuthCard({
  tool,
  sshKeys,
  onState,
  onDirty,
}: ToolAuthCardProps) {
  const { t } = useT();
  const { confirm, dialog } = useConfirm(t);
  const [removing, setRemoving] = useState("");
  const [error, setError] = useState("");
  const toolID = tool.descriptor.id;

  const remove = async (identity: ToolAuthIdentity) => {
    const accepted = await confirm({
      title: t("toolAuth.disconnectTitle"),
      message: t("toolAuth.disconnectMessage", { identity: identitySummary(identity) }),
      confirmLabel: t("toolAuth.disconnect"),
      danger: true,
    });
    if (!accepted) return;
    setRemoving(identity.key);
    setError("");
    try {
      onState(await removeToolAuth(toolID, identity.key));
    } catch (caught) {
      setError(toolAuthErrorMessage(caught, t));
    } finally {
      setRemoving("");
    }
  };

  return (
    <article className="th-tool-auth-card">
      <header className="th-tool-auth-card-head">
        <div>
          <h4>{t(`toolAuth.tool.${toolID}`)}</h4>
          <p>{t(`toolAuth.tool.${toolID}.description`)}</p>
        </div>
        <span className={`th-admin-badge ${tool.descriptor.available ? "th-admin-badge--on" : ""}`}>
          {tool.descriptor.available ? t("toolAuth.available") : t("toolAuth.unavailable")}
        </span>
      </header>
      {error !== "" ? <p className="th-alert th-alert--error">{error}</p> : null}
      {tool.state.identities.length === 0 ? (
        <p className="th-tool-auth-empty">{t("toolAuth.notConnected")}</p>
      ) : (
        <ul className="th-tool-auth-identities">
          {tool.state.identities.map((identity) => (
            <li key={identity.key}>
              <div>
                <strong>{identitySummary(identity)}</strong>
                <span>{t(`toolAuth.method.${identity.method}`)}</span>
              </div>
              <button
                className="th-btn th-btn--danger"
                type="button"
                disabled={removing !== ""}
                onClick={() => { void remove(identity); }}
              >
                {removing === identity.key ? t("toolAuth.disconnecting") : t("toolAuth.disconnect")}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="th-tool-auth-methods">
        {tool.descriptor.methods.map((method) => (
          <ToolAuthMethodForm
            key={method.id}
            tool={toolID}
            method={method}
            available={tool.descriptor.available}
            sshKeys={sshKeys}
            onState={onState}
            onDirty={(dirty) => onDirty(method.id, dirty)}
          />
        ))}
      </div>
      {dialog}
    </article>
  );
}
