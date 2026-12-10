import type { FormEvent } from "react";
import { useT } from "../../i18n";
import type { SshKey } from "../sshKeys/sshKeys";
import { ToolAuthFields } from "./ToolAuthFields";
import { toolAuthFieldsComplete } from "./toolAuthForm";
import type { ToolAuthFlow } from "./toolAuthCatalog";

interface ToolAuthFlowPanelProps {
  readonly flow: ToolAuthFlow;
  readonly values: Readonly<Record<string, string>>;
  readonly sshKeys: readonly SshKey[];
  readonly idPrefix: string;
  readonly busy: boolean;
  readonly onChange: (name: string, value: string) => void;
  readonly onResume: (event: FormEvent) => void;
  readonly onCancel: () => void;
}

export function ToolAuthFlowPanel({
  flow,
  values,
  sshKeys,
  idPrefix,
  busy,
  onChange,
  onResume,
  onCancel,
}: ToolAuthFlowPanelProps) {
  const { t } = useT();
  const step = flow.step;
  return (
    <div className="th-tool-auth-flow" aria-live="polite">
      {step.url === undefined ? null : (
        <a href={step.url} target="_blank" rel="noreferrer">
          {t("toolAuth.openAuthorization")}
        </a>
      )}
      {step.userCode === undefined ? null : (
        <p>{t("toolAuth.userCode")} <code>{step.userCode}</code></p>
      )}
      {step.kind === "device" || step.kind === "redirect" ? (
        <p>{t("toolAuth.waiting")}</p>
      ) : null}
      {step.kind === "prompt" ? (
        <form className="th-admin-form" onSubmit={onResume}>
          <ToolAuthFields
            fields={step.fields}
            values={values}
            sshKeys={sshKeys}
            idPrefix={idPrefix}
            disabled={busy}
            onChange={onChange}
          />
          <div className="th-admin-form-footer">
            <button
              className="th-btn th-btn--primary"
              type="submit"
              disabled={busy || !toolAuthFieldsComplete(step.fields, values)}
            >
              {t("toolAuth.completeLogin")}
            </button>
          </div>
        </form>
      ) : null}
      <button className="th-btn th-btn--ghost" type="button" disabled={busy} onClick={onCancel}>
        {t("toolAuth.cancel")}
      </button>
    </div>
  );
}
