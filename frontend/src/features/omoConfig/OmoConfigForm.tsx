import { createContext, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import Form, { getDefaultRegistry } from "@rjsf/core";
import {
  ADDITIONAL_PROPERTY_FLAG,
  getTemplate,
  getUiOptions,
  optionsList,
  titleId,
  descriptionId,
  errorId,
  helpId,
} from "@rjsf/utils";
import type {
  ArrayFieldItemTemplateProps,
  ArrayFieldTemplateProps,
  BaseInputTemplateProps,
  DescriptionFieldProps,
  ErrorListProps,
  FieldErrorProps,
  FieldHelpProps,
  FieldTemplateProps,
  IconButtonProps,
  MultiSchemaFieldTemplateProps,
  ObjectFieldTemplateProps,
  RJSFSchema,
  RegistryWidgetsType,
  StrictRJSFSchema,
  TemplatesType,
  TitleFieldProps,
  UiSchema,
  WidgetProps,
  WrapIfAdditionalTemplateProps,
} from "@rjsf/utils";
import validator from "@rjsf/validator-ajv8";
import { useT } from "../../i18n";
import { isRecord } from "../../lib/chatWsParseFields";
import { IconAlert, IconArrowDown, IconArrowUp, IconChevron, IconCopy, IconMinus, IconPlus, IconTrash, IconX } from "../../components/icons";
import { deriveFieldLabels, schemaObject } from "./omoConfigSchema";

type S = StrictRJSFSchema;

const uiSchema: UiSchema = {
  "ui:order": ["categories", "agents", "*"],
  "ui:submitButtonOptions": { norender: true },
};

interface SectionHeaderExtras {
  readonly titleInput: ReactNode | null;
  readonly tools: ReactNode | null;
}

const SectionHeaderExtrasContext = createContext<SectionHeaderExtras | null>(null);

function useSectionHeaderExtras(): SectionHeaderExtras | null {
  return useContext(SectionHeaderExtrasContext);
}

/** Id of the description FieldTemplate rendered for the control it wraps, or null when there is none. */
const FieldDescriptionContext = createContext<string | null>(null);

function useDescribedBy(id: string, invalid: boolean): string | undefined {
  const description = useContext(FieldDescriptionContext);
  const ids = [description, invalid ? errorId(id) : null].filter((part): part is string => part !== null);
  return ids.length > 0 ? ids.join(" ") : undefined;
}

function IconAction({ icon, label, className, onClick, disabled }: IconButtonProps & { icon: React.ReactNode; label: string; className: string }) {
  return (
    <button
      type="button"
      className={`th-btn-icon th-btn-icon--sm ${className}`}
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
    >
      {icon}
    </button>
  );
}

function AddButton(props: IconButtonProps) {
  const { t } = useT();
  return <IconAction {...props} icon={<IconPlus size={14} />} label={t("omoConfig.addItem")} className="th-omo-config-add" />;
}

function RemoveButton(props: IconButtonProps) {
  const { t } = useT();
  return <IconAction {...props} icon={<IconTrash size={14} />} label={t("omoConfig.removeField")} className="th-omo-config-remove" />;
}

function MoveUpButton(props: IconButtonProps) {
  const { t } = useT();
  return <IconAction {...props} icon={<IconArrowUp size={14} />} label={t("omoConfig.moveUp")} className="th-omo-config-move" />;
}

function MoveDownButton(props: IconButtonProps) {
  const { t } = useT();
  return <IconAction {...props} icon={<IconArrowDown size={14} />} label={t("omoConfig.moveDown")} className="th-omo-config-move" />;
}

function CopyButton(props: IconButtonProps) {
  const { t } = useT();
  return <IconAction {...props} icon={<IconCopy size={14} />} label={t("omoConfig.duplicate")} className="th-omo-config-copy" />;
}

function ClearButton(props: IconButtonProps) {
  const { t } = useT();
  return <IconAction {...props} icon={<IconX size={14} />} label={t("omoConfig.clearValue")} className="th-omo-config-clear" />;
}

function SubmitButton() {
  return null;
}

function TitleField({ id, title }: TitleFieldProps) {
  return <div id={id} className="th-omo-config-section-title">{title}</div>;
}

function DescriptionField({ id, description }: DescriptionFieldProps) {
  return description === undefined ? null : <div id={id} className="th-omo-config-section-description">{description}</div>;
}

function FieldHelp({ fieldPathId, help }: FieldHelpProps) {
  return help === undefined ? null : <div id={helpId(fieldPathId)} className="th-omo-config-help">{help}</div>;
}

function FieldError({ errors, fieldPathId }: FieldErrorProps) {
  if (errors === undefined || errors.length === 0) return null;
  return (
    <ul id={errorId(fieldPathId)} className="th-omo-config-errors" role="alert">
      {errors.map((error, index) => (
        <li key={index}>
          <IconAlert size={12} />
          {error}
        </li>
      ))}
    </ul>
  );
}

function ErrorList({ errors }: ErrorListProps) {
  const { t } = useT();
  return (
    <div className="th-omo-config-errorlist" role="alert">
      <div className="th-omo-config-errorlist-head">
        <IconAlert size={14} />
        {t(errors.length === 1 ? "omoConfig.problemsOne" : "omoConfig.problemsMany", { count: String(errors.length) })}
      </div>
      <ul>
        {errors.map((error, index) => (
          <li key={index}>
            <span className="th-omo-config-errorlist-path">{error.property || t("omoConfig.rootPath")}</span> {error.message}
          </li>
        ))}
      </ul>
    </div>
  );
}

function WrapIfAdditional(props: WrapIfAdditionalTemplateProps) {
  const { t } = useT();
  const { id, children, classNames, style, label, onKeyRename, onKeyRenameBlur, onRemoveProperty, disabled, readonly, schema, registry } = props;
  if (!(ADDITIONAL_PROPERTY_FLAG in schema)) {
    return <div className={classNames} style={style}>{children}</div>;
  }
  const Remove = getTemplate<"ButtonTemplates", unknown, S>("ButtonTemplates", registry, {}).RemoveButton;
  const blocked = disabled === true || readonly === true;
  if (schema.type === "object" || schema.type === "array") {
    const extras: SectionHeaderExtras = {
      titleInput: (
        <input
          className="th-input th-omo-config-mono th-omo-config-title-input"
          aria-label={t("omoConfig.key")}
          defaultValue={label}
          disabled={blocked}
          id={`${id}-key`}
          onBlur={(event) => onKeyRenameBlur(event)}
          onChange={(event) => onKeyRename?.(event.target.value)}
        />
      ),
      tools: <Remove onClick={onRemoveProperty} disabled={blocked} registry={registry} />,
    };
    return (
      <SectionHeaderExtrasContext.Provider value={extras}>
        <div className={classNames ?? ""} style={style}>{children}</div>
      </SectionHeaderExtrasContext.Provider>
    );
  }
  return (
    <div className={`${classNames ?? ""} th-omo-config-kv`} style={style}>
      <input
        className="th-input th-omo-config-mono th-omo-config-kv-key"
        aria-label={t("omoConfig.key")}
        defaultValue={label}
        disabled={blocked}
        id={`${id}-key`}
        onBlur={(event) => onKeyRenameBlur(event)}
        onChange={(event) => onKeyRename?.(event.target.value)}
      />
      <div className="th-omo-config-kv-value">{children}</div>
      <Remove onClick={onRemoveProperty} disabled={blocked} registry={registry} />
    </div>
  );
}

const WIDE_TYPES = new Set(["object", "array"]);

function hasType(schema: S, type: string): boolean {
  return Array.isArray(schema.type) ? schema.type.includes(type as never) : schema.type === type;
}

/** True when the value differs from what omo would use with the key left out. */
function isCustomized(value: unknown, schema: S): boolean {
  if (value === undefined) return false;
  if (schema.default !== undefined && JSON.stringify(value) === JSON.stringify(schema.default)) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) {
    const properties = isRecord(schema.properties) ? schema.properties as Record<string, S> : null;
    if (properties === null) return Object.keys(value).length > 0;
    return Object.entries(value).some(([key, child]) => isCustomized(child, properties[key] ?? {}));
  }
  return true;
}

function CountPill({ label, active }: { readonly label: string; readonly active: boolean }) {
  return <span className={`th-omo-config-section-count${active ? " th-omo-config-section-count--set" : ""}`}>{label}</span>;
}

function FieldTemplate(props: FieldTemplateProps) {
  const {
    id, children, classNames, style, label, displayLabel, rawDescription, rawErrors = [], help, errors,
    hidden, required, schema, uiSchema: fieldUiSchema, registry, onKeyRename, onKeyRenameBlur, onRemoveProperty,
    readonly, disabled, fieldPathId,
  } = props;
  if (hidden === true) return <div className="th-omo-config-hidden">{children}</div>;
  const constLeaf = typeof schema.const === "string" && schema.type === "string"
    && schema.oneOf === undefined && schema.anyOf === undefined
    && schema.properties === undefined && schema.items === undefined && schema.enum === undefined;
  if (constLeaf) return null;
  if (fieldPathId.path.length === 0) {
    return <div className="th-omo-config-rootfield">{children}{errors}{help}</div>;
  }
  const isWide = WIDE_TYPES.has(String(schema.type));
  const lastPath = fieldPathId.path[fieldPathId.path.length - 1];
  const isItem = typeof lastPath === "number";
  const isExtra = ADDITIONAL_PROPERTY_FLAG in schema;
  const bare = isItem || isExtra;
  const Wrap = getTemplate<"WrapIfAdditionalTemplate", unknown, S>("WrapIfAdditionalTemplate", registry, getUiOptions(fieldUiSchema));
  const invalid = rawErrors.length > 0;
  const extras = useSectionHeaderExtras();
  const itemTools = isItem && !isWide ? extras : null;
  const className = [
    classNames ?? "",
    "th-omo-config-field",
    isWide ? "th-omo-config-field--wide" : "",
    bare ? "th-omo-config-field--bare" : "",
    invalid ? "th-omo-config-field--bad" : "",
  ].filter((part) => part !== "").join(" ");
  const rawText = rawDescription ?? schema.description;
  const description = !bare && typeof rawText === "string" && rawText !== "" ? rawText : undefined;
  const fieldDescriptionId = description === undefined ? null : descriptionId(id);
  const descriptionText = fieldDescriptionId === null ? null : (
    <div id={fieldDescriptionId} className="th-omo-config-label-desc">{description}</div>
  );
  const showLabel = !bare && (displayLabel === true || hasType(schema, "boolean")) && Boolean(label);
  return (
    <Wrap
      classNames={className}
      style={style ?? {}}
      id={id}
      label={label}
      displayLabel={displayLabel === true}
      required={required === true}
      schema={schema}
      uiSchema={fieldUiSchema ?? {}}
      registry={registry}
      onKeyRename={onKeyRename}
      onKeyRenameBlur={onKeyRenameBlur}
      onRemoveProperty={onRemoveProperty}
      readonly={readonly}
      disabled={disabled}
    >
      {isWide ? (
        <>{children}{errors}{help}</>
      ) : (
        <>
          {bare && label !== "" ? <label htmlFor={id} className="th-omo-config-sr-only">{label}</label> : null}
          {showLabel ? (
            <div className="th-omo-config-label">
              <label htmlFor={id} className="th-omo-config-label-text">
                {label}
                {required === true ? <span className="th-omo-config-required" aria-hidden="true">*</span> : null}
              </label>
              {descriptionText}
              {errors}
              {help}
            </div>
          ) : null}
          <FieldDescriptionContext.Provider value={fieldDescriptionId}>
            <div className="th-omo-config-control">{children}</div>
          </FieldDescriptionContext.Provider>
          {itemTools === null || itemTools.tools === null ? null : (
            <div className="th-omo-config-array-item-tools">{itemTools.tools}</div>
          )}
          {!showLabel && (descriptionText !== null || rawErrors.length > 0 || props.rawHelp !== undefined) ? (
            <div className="th-omo-config-label th-omo-config-label--below">{descriptionText}{errors}{help}</div>
          ) : null}
        </>
      )}
    </Wrap>
  );
}

function ObjectFieldTemplate(props: ObjectFieldTemplateProps) {
  const { t } = useT();
  const { title, description, properties, registry, uiSchema: fieldUiSchema, fieldPathId, required, schema, onAddProperty, disabled, readonly, formData } = props;
  const options = getUiOptions(fieldUiSchema);
  const Title = getTemplate<"TitleFieldTemplate", unknown, S>("TitleFieldTemplate", registry, options);
  const Desc = getTemplate<"DescriptionFieldTemplate", unknown, S>("DescriptionFieldTemplate", registry, options);
  const isRoot = fieldPathId.path.length === 0;
  const isMap = schema.additionalProperties !== undefined && schema.additionalProperties !== false;
  const directTypes = Object.values((schema.properties ?? {}) as Record<string, { type?: string }>);
  const allScalar = directTypes.length > 0 && directTypes.every((property) => property.type !== "object" && property.type !== "array");
  const [open, setOpen] = useOpenState(fieldPathId.path.length === 1 && !isMap && allScalar);
  const collapsible = options["collapsible"] !== false;
  const bodyId = `${fieldPathId.$id}-body`;
  const extras = useSectionHeaderExtras();
  const propertySchemas = (schema.properties ?? {}) as Record<string, S>;
  const rows = (list: typeof properties) => list.map((property) => (
    property.hidden
      ? <div key={property.name} className="th-omo-config-hidden">{property.content}</div>
      : <div key={property.name} className="th-omo-config-row">{property.content}</div>
  ));
  if (isRoot) {
    const isScalar = (name: string) => {
      const resolved = registry.schemaUtils.retrieveSchema(propertySchemas[name] ?? {});
      return !WIDE_TYPES.has(String(resolved.type)) && resolved.properties === undefined;
    };
    const general = properties.filter((property) => !property.hidden && isScalar(property.name));
    const rest = properties.filter((property) => !general.includes(property));
    return (
      <section className="th-omo-config-section th-omo-config-section--root" id={fieldPathId.$id}>
        <SectionHeaderExtrasContext.Provider value={null}>
          {general.length === 0 ? null : (
            <section className="th-omo-config-section th-omo-config-section--general" data-depth="1" data-open="true">
              <header className="th-omo-config-section-head">
                <div className="th-omo-config-section-bar">
                  <span className="th-omo-config-section-toggle">
                    <span className="th-omo-config-section-title">{t("omoConfig.general")}</span>
                  </span>
                </div>
              </header>
              <div className="th-omo-config-card">{rows(general)}</div>
            </section>
          )}
          <div id={bodyId} className="th-omo-config-card">{rows(rest)}</div>
        </SectionHeaderExtrasContext.Provider>
      </section>
    );
  }
  const body = (
    <div className="th-omo-config-card" hidden={!open}>
      <SectionHeaderExtrasContext.Provider value={null}>{rows(properties)}</SectionHeaderExtrasContext.Provider>
    </div>
  );
  const canAddEntry = schema.additionalProperties !== undefined && schema.additionalProperties !== false;
  const value = isRecord(formData) ? formData : {};
  const setCount = isMap
    ? Object.keys(value).length
    : Object.keys(propertySchemas).filter((name) => isCustomized(value[name], propertySchemas[name] ?? {})).length;
  const countLabel = isMap
    ? t(setCount === 1 ? "omoConfig.countEntriesOne" : "omoConfig.countEntriesMany", { count: String(setCount) })
    : t("omoConfig.countSet", { count: String(setCount), total: String(Object.keys(propertySchemas).length) });
  const summary = (
    <>
      <span className="th-omo-config-chevron-box" aria-hidden="true">
        <IconChevron size={14} className={open ? "th-omo-config-chevron--open" : "th-omo-config-chevron"} />
      </span>
      {extras !== null && extras.titleInput !== null ? extras.titleInput : (
        <Title id={titleId(fieldPathId)} title={title} required={required === true} schema={schema} registry={registry} />
      )}
      <CountPill label={countLabel} active={setCount > 0} />
    </>
  );
  return (
    <section className="th-omo-config-section" id={fieldPathId.$id} data-depth={Math.min(fieldPathId.path.length, 4)} data-open={open}>
      <header className="th-omo-config-section-head">
        <div className="th-omo-config-section-bar">
          {collapsible ? (
            <button type="button" className="th-omo-config-section-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)}>
              {summary}
            </button>
          ) : <span className="th-omo-config-section-toggle">{summary}</span>}
          {extras !== null && extras.tools !== null ? <div className="th-omo-config-section-tools">{extras.tools}</div> : null}
          {canAddEntry ? (
            <button
              type="button"
              className="th-btn-icon th-btn-icon--sm th-omo-config-add"
              onClick={onAddProperty}
              disabled={disabled === true || readonly === true}
              aria-label={t("omoConfig.addEntry")}
              title={t("omoConfig.addEntry")}
            >
              <IconPlus size={14} />
            </button>
          ) : null}
        </div>
        {description === undefined || !open ? null : <Desc id={descriptionId(fieldPathId)} description={description} schema={schema} registry={registry} />}
      </header>
      <div id={bodyId}>{body}</div>
    </section>
  );
}

function useOpenState(initial: boolean): [boolean, (next: boolean) => void] {
  return useState(initial);
}

function ArrayFieldItemTemplate(props: ArrayFieldItemTemplateProps) {
  const { t } = useT();
  const { children, buttonsProps, hasToolbar, index } = props;
  const Buttons = getDefaultRegistry().templates.ArrayFieldItemButtonsTemplate;
  const extras: SectionHeaderExtras = {
    titleInput: null,
    tools: hasToolbar ? (
      <div className="th-omo-config-array-item-tools" role="group" aria-label={t("omoConfig.itemActions", { index: String(index + 1) })}>
        <span className="th-omo-config-array-index" aria-hidden="true">{index + 1}</span>
        <Buttons {...buttonsProps} />
      </div>
    ) : null,
  };
  return (
    <SectionHeaderExtrasContext.Provider value={extras}>
      <div className="th-omo-config-array-item">{children}</div>
    </SectionHeaderExtrasContext.Provider>
  );
}

function ArrayFieldTemplate(props: ArrayFieldTemplateProps) {
  const { t } = useT();
  const { items, canAdd, onAddClick, title, schema, disabled, readonly, registry, uiSchema: fieldUiSchema, fieldPathId, required } = props;
  const options = getUiOptions(fieldUiSchema);
  const Title = getTemplate<"TitleFieldTemplate", unknown, S>("TitleFieldTemplate", registry, options);
  const Desc = getTemplate<"DescriptionFieldTemplate", unknown, S>("DescriptionFieldTemplate", registry, options);
  const countLabel = t(items.length === 1 ? "omoConfig.countItemsOne" : "omoConfig.countItemsMany", { count: String(items.length) });
  return (
    <section className="th-omo-config-section th-omo-config-section--list" id={fieldPathId.$id} data-depth={Math.min(fieldPathId.path.length, 4)} data-open="true">
      <header className="th-omo-config-section-head">
        <div className="th-omo-config-section-bar">
          <span className="th-omo-config-section-toggle">
            <Title id={titleId(fieldPathId)} title={title} required={required === true} schema={schema} registry={registry} />
          </span>
          <CountPill label={countLabel} active={items.length > 0} />
          {canAdd === true ? (
            <button
              type="button"
              className="th-btn-icon th-btn-icon--sm th-omo-config-add"
              onClick={onAddClick}
              disabled={disabled === true || readonly === true}
              aria-label={t("omoConfig.addItem")}
              title={t("omoConfig.addItem")}
            >
              <IconPlus size={14} />
            </button>
          ) : null}
        </div>
        {typeof schema.description === "string" ? (
          <Desc id={descriptionId(fieldPathId)} description={schema.description} schema={schema} registry={registry} />
        ) : null}
      </header>
      <div className="th-omo-config-card">
        {items.length === 0 ? <div className="th-omo-config-empty">{t("omoConfig.emptyArray")}</div> : items}
      </div>
    </section>
  );
}

const MONO_ID = /path|command|url|dir/i;

function BaseInputTemplate(props: BaseInputTemplateProps) {
  const { id, type, value, placeholder, required, disabled, readonly, autofocus, onChange, onChangeOverride, onBlur, onFocus, options, schema, rawErrors = [], htmlName } = props;
  const mono = options["mono"] === true || schema.format === "uri" || MONO_ID.test(id);
  const suffix = typeof options["suffix"] === "string" ? options["suffix"] : undefined;
  const handleChange = onChangeOverride ?? ((event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value === "" ? options.emptyValue : event.target.value));
  const width = typeof options["width"] === "number" ? options["width"] : (type === "number" || type === "integer") ? 96 : undefined;
  const step = type === "integer" || type === "number"
    ? String(schema.multipleOf ?? (type === "integer" ? 1 : "any"))
    : undefined;
  const describedBy = useDescribedBy(id, rawErrors.length > 0);
  return (
    <div className="th-omo-config-input-wrap">
      <input
        id={id}
        name={htmlName ?? id}
        className={`th-input${mono ? " th-omo-config-mono" : ""}`}
        type={type === "integer" ? "number" : type}
        step={step}
        value={value ?? ""}
        style={width === undefined ? undefined : { width }}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        readOnly={readonly}
        autoFocus={autofocus}
        aria-invalid={rawErrors.length > 0 || undefined}
        aria-describedby={describedBy}
        onChange={handleChange}
        onBlur={(event) => onBlur(id, event.target.value)}
        onFocus={(event) => onFocus(id, event.target.value)}
      />
      {suffix === undefined ? null : <span className="th-omo-config-suffix">{suffix}</span>}
    </div>
  );
}

function SwitchWidget({ id, value, disabled, readonly, onChange, label }: WidgetProps) {
  const { t } = useT();
  const on = Boolean(value);
  const describedBy = useDescribedBy(id, false);
  const blocked = disabled === true || readonly === true;
  return (
    <span className="th-omo-config-switch-wrap">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        aria-describedby={describedBy}
        disabled={blocked}
        className="th-omo-config-switch"
        onClick={() => onChange(!on)}
      >
        <span className="th-omo-config-switch-knob" />
      </button>
      <span className="th-omo-config-switch-state" aria-hidden="true" data-on={on}>{t(on ? "omoConfig.on" : "omoConfig.off")}</span>
    </span>
  );
}

function SegmentedWidget({ id, options, value, disabled, readonly, onChange, schema }: WidgetProps) {
  const list = options.enumOptions ?? [];
  const describedBy = useDescribedBy(id, false);
  return (
    <div id={id} className="th-omo-config-seg" role="radiogroup" aria-label={schema.title} aria-describedby={describedBy}>
      {list.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          disabled={disabled === true || readonly === true}
          className="th-omo-config-seg-option"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SelectWidget(props: WidgetProps) {
  const { t } = useT();
  const { id, options, value, disabled, readonly, onChange, onBlur, onFocus, placeholder, multiple, schema, rawErrors = [] } = props;
  const list = optionsList<S>(schema, options as never) ?? options.enumOptions ?? [];
  const describedBy = useDescribedBy(id, rawErrors.length > 0);
  if (multiple === true) {
    const current = Array.isArray(value) ? value : [];
    return (
      <div className="th-omo-config-chips" role="group" aria-label={schema.title} aria-describedby={describedBy}>
        {list.map((option) => {
          const on = current.includes(option.value);
          return (
            <button
              key={String(option.value)}
              type="button"
              aria-pressed={on}
              disabled={disabled === true || readonly === true}
              className="th-btn th-btn--ghost th-btn--sm"
              onClick={() => onChange(on ? current.filter((entry: unknown) => entry !== option.value) : [...current, option.value])}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    );
  }
  if (list.length > 4 || list.some((option) => String(option.label).length > 12)) {
    return (
      <div className="th-omo-config-select">
        <select
          id={id}
          className="th-input"
          value={typeof value === "string" || typeof value === "number" ? value : ""}
          disabled={disabled === true || readonly === true}
          aria-invalid={rawErrors.length > 0 || undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value === "" ? options.emptyValue : event.target.value)}
          onBlur={(event) => onBlur(id, event.target.value)}
          onFocus={(event) => onFocus(id, event.target.value)}
        >
          <option value="">{placeholder ?? t("omoConfig.selectPlaceholder")}</option>
          {list.map((option) => (
            <option key={String(option.value)} value={String(option.value)}>{String(option.label)}</option>
          ))}
        </select>
        <IconChevron size={14} className="th-omo-config-select-chevron" />
      </div>
    );
  }
  return <SegmentedWidget {...props} />;
}

function MultiSchemaFieldTemplate({ selector, optionSchemaField }: MultiSchemaFieldTemplateProps<RJSFSchema, S>) {
  return (
    <div className="th-omo-config-union">
      {selector}
      {optionSchemaField}
    </div>
  );
}

function StepperWidget({ id, value, disabled, readonly, onChange, schema, label }: WidgetProps) {
  const { t } = useT();
  const min = schema.minimum;
  const max = schema.maximum;
  const step = schema.multipleOf ?? (schema.type === "integer" ? 1 : 0.1);
  const numeric = typeof value === "number" ? value : min ?? 0;
  const set = (next: number) => onChange(Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min ?? Number.NEGATIVE_INFINITY, next)));
  const blocked = disabled === true || readonly === true;
  const describedBy = useDescribedBy(id, false);
  return (
    <div className="th-omo-config-stepper" role="group" aria-label={label}>
      <button type="button" className="th-btn-icon th-btn-icon--sm" aria-label={t("omoConfig.decrease", { label })} disabled={blocked || (min !== undefined && numeric <= min)} onClick={() => set(numeric - step)}>
        <IconMinus size={14} />
      </button>
      <input
        id={id}
        className="th-omo-config-stepper-value"
        type="number"
        inputMode="numeric"
        step={schema.multipleOf ?? (schema.type === "integer" ? 1 : 0.1)}
        value={typeof value === "number" ? String(value) : ""}
        disabled={blocked}
        aria-label={label}
        aria-describedby={describedBy}
        onChange={(event) => {
          const raw = event.target.value;
          if (raw === "") onChange(undefined);
          else if (!Number.isNaN(Number(raw))) set(Number(raw));
        }}
      />
      <button type="button" className="th-btn-icon th-btn-icon--sm" aria-label={t("omoConfig.increase", { label })} disabled={blocked || (max !== undefined && numeric >= max)} onClick={() => set(numeric + step)}>
        <IconPlus size={14} />
      </button>
    </div>
  );
}

function TextWidget(props: WidgetProps) {
  if ((props.schema.type === "integer" || props.schema.type === "number") && props.options["stepper"] !== false) {
    return <StepperWidget {...props} />;
  }
  const Base = props.registry.templates.BaseInputTemplate;
  return <Base {...props} />;
}

function TextareaWidget({ id, value, disabled, readonly, onChange, options, rawErrors = [] }: WidgetProps) {
  const describedBy = useDescribedBy(id, rawErrors.length > 0);
  return (
    <textarea
      id={id}
      className="th-input th-omo-config-mono th-omo-config-textarea"
      rows={typeof options["rows"] === "number" ? options["rows"] : 4}
      value={value ?? ""}
      disabled={disabled === true}
      readOnly={readonly === true}
      aria-invalid={rawErrors.length > 0 || undefined}
      aria-describedby={describedBy}
      onChange={(event) => onChange(event.target.value === "" ? options.emptyValue : event.target.value)}
    />
  );
}

const templates: Partial<TemplatesType<RJSFSchema, S, Record<string, unknown>>> = {
  FieldTemplate,
  ObjectFieldTemplate,
  ArrayFieldTemplate,
  ArrayFieldItemTemplate,
  MultiSchemaFieldTemplate,
  BaseInputTemplate,
  TitleFieldTemplate: TitleField,
  DescriptionFieldTemplate: DescriptionField,
  FieldHelpTemplate: FieldHelp,
  FieldErrorTemplate: FieldError,
  ErrorListTemplate: ErrorList,
  WrapIfAdditionalTemplate: WrapIfAdditional,
  ButtonTemplates: { AddButton, RemoveButton, MoveUpButton, MoveDownButton, CopyButton, ClearButton, SubmitButton },
};

const widgets = {
  CheckboxWidget: SwitchWidget,
  SelectWidget,
  TextareaWidget,
  TextWidget,
  UpDownWidget: StepperWidget,
  RangeWidget: StepperWidget,
} satisfies RegistryWidgetsType;

export interface OmoConfigFormProps {
  readonly value: Record<string, unknown>;
  readonly schema: unknown;
  readonly onChange: (value: Record<string, unknown>) => void;
}

export function OmoConfigForm({ value, schema, onChange }: OmoConfigFormProps) {
  const { t } = useT();
  const rootSchema = schemaObject(schema);
  const decoratedSchema = useMemo(
    () => rootSchema === null ? null : deriveFieldLabels(structuredClone(rootSchema), t),
    [rootSchema, t],
  );
  if (rootSchema === null || decoratedSchema === null) {
    return <p className="th-provider-status-note">{t("omoConfig.noFormFields")}</p>;
  }

  return (
    <Form
      id="th-omo-config-rjsf"
      idPrefix="th-omo-config-rjsf-field"
      className="th-omo-config-rjsf th-omo-config-form"
      schema={decoratedSchema as RJSFSchema}
      uiSchema={uiSchema}
      formData={value}
      validator={validator}
      templates={templates}
      widgets={widgets}
      noHtml5Validate
      omitExtraData={false}
      onChange={({ formData }) => {
        if (isRecord(formData)) onChange(formData);
      }}
    />
  );
}
