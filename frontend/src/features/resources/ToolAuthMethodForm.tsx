import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { useT } from "../../i18n";
import { apiErrorCode } from "../../lib/api";
import type { SshKey } from "../sshKeys/sshKeys";
import { ToolAuthFields } from "./ToolAuthFields";
import { ToolAuthFlowPanel } from "./ToolAuthFlowPanel";
import { toolAuthErrorMessage } from "./toolAuthError";
import { toolAuthFieldsComplete } from "./toolAuthForm";
import {
  beginToolAuth,
  cancelToolAuth,
  getToolAuthFlow,
  getToolAuthState,
  resumeToolAuth,
  submitToolAuth,
} from "./toolAuthCatalog";
import type {
  ToolAuthFlow,
  ToolAuthMethod,
  ToolAuthState,
} from "./toolAuthCatalog";

interface ToolAuthMethodFormProps {
  readonly tool: string;
  readonly method: ToolAuthMethod;
  readonly available: boolean;
  readonly sshKeys: readonly SshKey[];
  readonly onState: (state: ToolAuthState) => void;
  readonly onDirty: (dirty: boolean) => void;
}

function initialValues(method: ToolAuthMethod): Record<string, string> {
  return Object.fromEntries(method.fields.map((field) => [
    field.name, field.defaultValue ?? "",
  ]));
}

export function ToolAuthMethodForm({
  tool,
  method,
  available,
  sshKeys,
  onState,
  onDirty,
}: ToolAuthMethodFormProps) {
  const { t } = useT();
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>(() => initialValues(method));
  const [promptValues, setPromptValues] = useState<Record<string, string>>({});
  const [flow, setFlow] = useState<ToolAuthFlow | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (flow === null ||
      (flow.step.kind !== "device" && flow.step.kind !== "redirect")) return;
    let disposed = false;
    const delay = Math.max(250, flow.step.pollAfterMs || 1_000);
    const timer = window.setTimeout(() => {
      void getToolAuthFlow(tool, flow.flowId).then(async (step) => {
        if (disposed) return;
        if (step.kind === "done") {
          const state = await getToolAuthState(tool);
          if (disposed) return;
          onState(state);
          setFlow(null);
          onDirty(false);
          setSuccess(t("toolAuth.connected"));
          return;
        }
        if (step.kind === "failed") {
          setFlow((current) => current === null ? null : { ...current, step });
          setError(t("toolAuth.error.loginFailed"));
          return;
        }
        setFlow((current) => current === null ? null : { ...current, step });
      }).catch((caught: unknown) => {
        if (disposed) return;
        if (apiErrorCode(caught) === "flow_expired") {
          setFlow(null);
          onDirty(false);
        }
        setError(toolAuthErrorMessage(caught, t));
      });
    }, delay);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
    };
  }, [flow, onDirty, onState, t, tool]);

  const change = (name: string, value: string) => {
    setValues((current) => ({ ...current, [name]: value }));
    onDirty(true);
    setError("");
    setSuccess("");
  };

  const reset = () => {
    setValues(initialValues(method));
    setPromptValues({});
    onDirty(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!available || !toolAuthFieldsComplete(method.fields, values)) return;
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      if (method.interaction === "one-shot") {
        onState(await submitToolAuth(tool, method.id, values));
        reset();
        setSuccess(t("toolAuth.savedGeneric"));
      } else {
        setFlow(await beginToolAuth(tool, method.id, values));
        onDirty(true);
      }
    } catch (caught) {
      setError(toolAuthErrorMessage(caught, t));
    } finally {
      setBusy(false);
    }
  };

  const resume = async (event: FormEvent) => {
    event.preventDefault();
    if (flow === null || !toolAuthFieldsComplete(flow.step.fields, promptValues)) return;
    setBusy(true);
    setError("");
    try {
      const step = await resumeToolAuth(tool, flow.flowId, promptValues);
      if (step.kind === "done") {
        onState(await getToolAuthState(tool));
        setFlow(null);
        reset();
        setSuccess(t("toolAuth.connected"));
      } else {
        setFlow((current) => current === null ? null : { ...current, step });
      }
    } catch (caught) {
      setError(toolAuthErrorMessage(caught, t));
      try {
        const step = await getToolAuthFlow(tool, flow.flowId);
        setFlow((current) => current === null ? null : { ...current, step });
      } catch {
        // Keep the original prompt available when the flow itself cannot be re-read.
      }
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    if (flow === null) return;
    setBusy(true);
    setError("");
    try {
      await cancelToolAuth(tool, flow.flowId);
      setFlow(null);
      setPromptValues({});
      onDirty(false);
      setSuccess(t("toolAuth.cancelled"));
    } catch (caught) {
      setError(toolAuthErrorMessage(caught, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="th-tool-auth-method">
      <summary>
        <span>{t(`toolAuth.method.${method.id}`)}</span>
        <span className="th-admin-badge">
          {method.interaction === "interactive"
            ? t("toolAuth.interactive")
            : t("toolAuth.oneShot")}
        </span>
      </summary>
      <form className="th-admin-form th-tool-auth-method-form" onSubmit={submit}>
        <ToolAuthFields
          fields={method.fields}
          values={values}
          sshKeys={sshKeys}
          idPrefix={`${id}-setup`}
          disabled={busy || !available || flow !== null}
          onChange={change}
        />
        <div className="th-admin-form-footer">
          <button
            className="th-btn th-btn--primary"
            type="submit"
            disabled={busy || !available || flow !== null ||
              !toolAuthFieldsComplete(method.fields, values)}
          >
            {busy
              ? t("toolAuth.working")
              : method.interaction === "interactive"
                ? t("toolAuth.connect")
                : t("toolAuth.submit")}
          </button>
        </div>
      </form>
      {flow === null ? null : (
        <ToolAuthFlowPanel
          flow={flow}
          values={promptValues}
          sshKeys={sshKeys}
          idPrefix={`${id}-prompt`}
          busy={busy}
          onChange={(name, value) => setPromptValues((current) => ({
            ...current, [name]: value,
          }))}
          onResume={resume}
          onCancel={() => { void cancel(); }}
        />
      )}
      {success !== "" ? <p className="th-admin-notice">{success}</p> : null}
      {error !== "" ? <p className="th-alert th-alert--error">{error}</p> : null}
    </details>
  );
}
