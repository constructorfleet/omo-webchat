import Form from "@rjsf/core";
import type { IconButtonProps, RJSFSchema, UiSchema } from "@rjsf/utils";
import validator from "@rjsf/validator-ajv8";
import { isRecord } from "../../lib/chatWsParseFields";
import { useT } from "../../i18n";
import { schemaObject } from "./omoConfigSchema";

const uiSchema: UiSchema = {
  "ui:order": ["categories", "agents", "*"],
  "ui:submitButtonOptions": { norender: true },
};

function AddButton({ id, onClick, disabled, title }: IconButtonProps) {
  const { t } = useT();
  const label = t("omoConfig.addField");
  return (
    <button id={id} className="th-btn th-btn--ghost" type="button" onClick={onClick} disabled={disabled} title={title ?? label}>
      {label}
    </button>
  );
}

function RemoveButton({ id, onClick, disabled, title }: IconButtonProps) {
  const { t } = useT();
  const label = t("omoConfig.removeField");
  return (
    <button id={id} className="th-btn th-btn--ghost" type="button" onClick={onClick} disabled={disabled} title={title ?? label}>
      {label}
    </button>
  );
}

export interface OmoConfigFormProps {
  readonly value: Record<string, unknown>;
  readonly schema: unknown;
  readonly onChange: (value: Record<string, unknown>) => void;
}

export function OmoConfigForm({ value, schema, onChange }: OmoConfigFormProps) {
  const { t } = useT();
  const rootSchema = schemaObject(schema);
  if (rootSchema === null) return <p className="th-provider-status-note">{t("omoConfig.noFormFields")}</p>;

  return (
    <Form
      id="th-omo-config-rjsf"
      idPrefix="th-omo-config-rjsf-field"
      className="th-omo-config-rjsf"
      schema={rootSchema as RJSFSchema}
      uiSchema={uiSchema}
      formData={value}
      validator={validator}
      noHtml5Validate
      omitExtraData={false}
      templates={{ ButtonTemplates: { AddButton, RemoveButton } }}
      onChange={({ formData }) => {
        if (isRecord(formData)) onChange(formData);
      }}
    />
  );
}
