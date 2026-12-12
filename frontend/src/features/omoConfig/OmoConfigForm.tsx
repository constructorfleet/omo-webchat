import Form, { getDefaultRegistry } from "@rjsf/core";
import type {
  ArrayFieldItemTemplateProps,
  ArrayFieldTemplateProps,
  FieldTemplateProps,
  IconButtonProps,
  ObjectFieldTemplateProps,
  RJSFSchema,
  UiSchema,
} from "@rjsf/utils";
import validator from "@rjsf/validator-ajv8";
import { isRecord } from "../../lib/chatWsParseFields";
import { useT } from "../../i18n";
import { IconPlus, IconTrash } from "../../components/icons";
import { schemaObject } from "./omoConfigSchema";

const uiSchema: UiSchema = {
  "ui:order": ["categories", "agents", "*"],
  "ui:submitButtonOptions": { norender: true },
};

function AddButton({ id, onClick, disabled, title }: IconButtonProps) {
  const { t } = useT();
  const label = t("omoConfig.addField");
  return (
    <button
      id={id}
      className="th-btn-icon th-omo-config-add"
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-label={label}
    >
      <IconPlus size={14} />
    </button>
  );
}

function RemoveButton({ id, onClick, disabled, title }: IconButtonProps) {
  const { t } = useT();
  const label = t("omoConfig.removeField");
  return (
    <button
      id={id}
      className="th-btn-icon th-btn-icon--danger th-omo-config-remove"
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-label={label}
    >
      <IconTrash size={14} />
    </button>
  );
}

function ObjectFieldTemplate({ title, description, properties, fieldPathId, optionalDataControl }: ObjectFieldTemplateProps) {
  const visible = properties.filter((property) => !property.hidden);
  if (visible.length === 0 && optionalDataControl === undefined) return null;
  const rows = (
    <>
      {visible.map((property) => (
        <div key={property.name} className="th-omo-config-field-row" data-th-field={property.name}>
          {property.content}
        </div>
      ))}
      {optionalDataControl}
    </>
  );
  if (fieldPathId.path.length === 0) {
    return <div className="th-omo-config-sections">{rows}</div>;
  }
  return (
    <section className="th-omo-config-section" id={fieldPathId.$id}>
      {title !== "" || description !== undefined ? (
        <header className="th-omo-config-section-head">
          {title !== "" ? <h4 className="th-omo-config-section-title">{title}</h4> : null}
          {description !== undefined ? <p className="th-omo-config-section-description">{description}</p> : null}
        </header>
      ) : null}
      <div className="th-omo-config-section-body">{rows}</div>
    </section>
  );
}

function ArrayFieldItemTemplate({ children, buttonsProps, index, hasToolbar }: ArrayFieldItemTemplateProps) {
  const Buttons = getDefaultRegistry().templates.ArrayFieldItemButtonsTemplate;
  return (
    <div className="th-omo-config-array-item">
      <div className="th-omo-config-array-item-body">{children}</div>
      <div className="th-omo-config-array-item-tools">
        <span className="th-omo-config-array-index" aria-hidden="true">{index + 1}</span>
        {hasToolbar ? <Buttons {...buttonsProps} /> : null}
      </div>
    </div>
  );
}

function ArrayFieldTemplate({ title, items, canAdd, onAddClick, fieldPathId }: ArrayFieldTemplateProps) {
  const { t } = useT();
  const isRoot = fieldPathId.path.length === 0;
  return (
    <div className="th-omo-config-array" id={isRoot ? undefined : fieldPathId.$id}>
      {title !== "" && !isRoot ? <p className="th-omo-config-label th-omo-config-array-title">{title}</p> : null}
      <div className="th-omo-config-array-list">{items}</div>
      {canAdd ? (
        <button type="button" className="th-btn-icon th-omo-config-add" onClick={onAddClick} aria-label={t("omoConfig.addItem")} title={t("omoConfig.addItem")}>
          <IconPlus size={14} />
        </button>
      ) : null}
    </div>
  );
}

function FieldTemplate({ id, label, required, description, children, errors, rawErrors, displayLabel, hidden, schema }: FieldTemplateProps) {
  if (hidden === true) return null;
  const container = schema.type === "object" || schema.type === "array";
  const showLabel = container !== true && displayLabel !== false && label !== "";
  return (
    <div className={`th-omo-config-field${(rawErrors?.length ?? 0) > 0 ? " th-omo-config-field--invalid" : ""}`}>
      {showLabel ? (
        <label className="th-omo-config-label" htmlFor={id}>
          {label}
          {required === true ? (
            <span className="th-omo-config-required" aria-hidden="true">
              {" *"}
            </span>
          ) : null}
        </label>
      ) : null}
      {description}
      {children}
      {errors}
    </div>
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
      templates={{
        ObjectFieldTemplate,
        ArrayFieldTemplate,
        ArrayFieldItemTemplate,
        FieldTemplate,
        ButtonTemplates: { AddButton, RemoveButton },
      }}
      onChange={({ formData }) => {
        if (isRecord(formData)) onChange(formData);
      }}
    />
  );
}
