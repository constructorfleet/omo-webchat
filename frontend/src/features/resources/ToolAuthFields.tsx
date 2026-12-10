import type { ChangeEvent } from "react";
import type { SshKey } from "../sshKeys/sshKeys";
import { useT } from "../../i18n";
import type { ToolAuthField } from "./toolAuthCatalog";

interface ToolAuthFieldsProps {
  readonly fields: readonly ToolAuthField[];
  readonly values: Readonly<Record<string, string>>;
  readonly sshKeys: readonly SshKey[];
  readonly idPrefix: string;
  readonly disabled: boolean;
  readonly onChange: (name: string, value: string) => void;
}

export function ToolAuthFields({
  fields,
  values,
  sshKeys,
  idPrefix,
  disabled,
  onChange,
}: ToolAuthFieldsProps) {
  const { t } = useT();
  return (
    <>
      {fields.map((field) => {
        const id = `${idPrefix}-${field.name}`;
        const value = values[field.name] ?? field.defaultValue ?? "";
        const common = {
          id,
          name: field.name,
          required: field.required,
          disabled,
          maxLength: field.maxBytes,
          value,
          onChange: (
            event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
          ) => onChange(field.name, event.target.value),
        };
        return (
          <label
            className={`th-field ${field.kind === "secret-multiline" ? "th-field--wide" : ""}`}
            htmlFor={id}
            key={field.name}
          >
            <span>
              {t(`toolAuth.field.${field.name}`)}
              {field.required ? <span aria-hidden="true"> *</span> : null}
            </span>
            {field.kind === "select" ? (
              <select className="th-input" {...common}>
                <option value="">{t("toolAuth.select")}</option>
                {field.options.map((option) => (
                  <option key={option} value={option}>{option}</option>
                ))}
              </select>
            ) : field.kind === "ssh-key" ? (
              <select className="th-input" {...common}>
                <option value="">{t("toolAuth.selectSshKey")}</option>
                {sshKeys.map((key) => (
                  <option key={key.name} value={key.name}>
                    {key.name} · {key.fingerprint}
                  </option>
                ))}
              </select>
            ) : field.kind === "secret-multiline" ? (
              <textarea
                className="th-input th-input--mono th-tool-auth-textarea"
                autoComplete="off"
                spellCheck={false}
                {...common}
              />
            ) : (
              <input
                className={`th-input ${field.kind === "secret" ? "th-input--mono" : ""}`}
                type={field.kind === "secret" ? "password" : field.kind === "url" ? "url" : "text"}
                autoComplete="off"
                pattern={field.pattern}
                spellCheck={field.kind !== "secret"}
                {...common}
              />
            )}
          </label>
        );
      })}
    </>
  );
}
