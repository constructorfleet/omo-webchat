import { useState } from "react";
import type { ReactElement } from "react";
import { useT } from "../../i18n";
import { isRecord } from "../../lib/chatWsParseFields";
import type { NativeConfigKind } from "./nativeConfig";

export interface NativeServersFormProps {
  readonly kind: NativeConfigKind;
  readonly value: Record<string, unknown>;
  readonly onChange: (next: Record<string, unknown>) => void;
}

function rootKey(kind: NativeConfigKind): string {
  return kind === "mcp" ? "mcpServers" : "lsp";
}

function serverEntries(kind: NativeConfigKind, value: Record<string, unknown>): readonly [string, Record<string, unknown>][] {
  const servers = value[rootKey(kind)];
  if (!isRecord(servers)) return [];
  return Object.entries(servers).map(([name, entry]) => [name, isRecord(entry) ? entry : {}]);
}

function withServers(kind: NativeConfigKind, value: Record<string, unknown>, servers: Record<string, unknown>): Record<string, unknown> {
  return { ...value, [rootKey(kind)]: servers };
}

function argsText(entry: Record<string, unknown>): string {
  return Array.isArray(entry["args"]) ? entry["args"].map((item) => String(item)).join(" ") : "";
}

function envText(entry: Record<string, unknown>): string {
  const env = entry["env"];
  if (!isRecord(env)) return "";
  return Object.entries(env).map(([name, value]) => `${name}=${String(value)}`).join("\n");
}

function parseArgs(text: string): readonly string[] {
  return text.split(/\s+/u).filter((part) => part !== "");
}

function parseEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") continue;
    const index = trimmed.indexOf("=");
    if (index <= 0) continue;
    env[trimmed.slice(0, index)] = trimmed.slice(index + 1);
  }
  return env;
}

export function NativeServersForm({ kind, value, onChange }: NativeServersFormProps): ReactElement {
  const { t } = useT();
  const [newName, setNewName] = useState("");
  const entries = serverEntries(kind, value);
  const update = (name: string, patch: Record<string, unknown>): void => {
    const servers: Record<string, unknown> = {};
    for (const [key, entry] of entries) servers[key] = key === name ? { ...entry, ...patch } : entry;
    onChange(withServers(kind, value, servers));
  };
  const remove = (name: string): void => {
    const servers: Record<string, unknown> = {};
    for (const [key, entry] of entries) if (key !== name) servers[key] = entry;
    onChange(withServers(kind, value, servers));
  };
  const add = (): void => {
    const name = newName.trim();
    if (name === "" || entries.some(([key]) => key === name)) return;
    onChange(withServers(kind, value, { ...Object.fromEntries(entries), [name]: { command: "" } }));
    setNewName("");
  };

  return (
    <div className="th-native-form">
      {entries.length === 0 ? <p className="th-admin-empty">{t("nativeConfig.form.empty")}</p> : null}
      {entries.map(([name, entry]) => (
        <section className="th-native-form-server" key={name} aria-label={name}>
          <header className="th-native-form-head">
            <h6 className="th-native-form-name">{name}</h6>
            <button type="button" className="th-btn th-btn--danger-outline" onClick={() => remove(name)}>
              {t("nativeConfig.form.remove")}
            </button>
          </header>
          <label className="th-field">
            <span className="th-field-label">{t("nativeConfig.form.command")}</span>
            <input
              className="th-input"
              value={typeof entry["command"] === "string" ? entry["command"] : ""}
              onChange={(event) => update(name, { command: event.currentTarget.value })}
            />
          </label>
          <label className="th-field">
            <span className="th-field-label">{t("nativeConfig.form.args")}</span>
            <input
              className="th-input"
              value={argsText(entry)}
              onChange={(event) => update(name, { args: parseArgs(event.currentTarget.value) })}
            />
          </label>
          {kind === "mcp" ? (
            <label className="th-field">
              <span className="th-field-label">{t("nativeConfig.form.env")}</span>
              <textarea
                className="th-input"
                rows={3}
                value={envText(entry)}
                onChange={(event) => update(name, { env: parseEnv(event.currentTarget.value) })}
              />
            </label>
          ) : null}
        </section>
      ))}
      <div className="th-native-form-add">
        <input
          className="th-input"
          aria-label={t("nativeConfig.form.newName")}
          placeholder={t("nativeConfig.form.newName")}
          value={newName}
          onChange={(event) => setNewName(event.currentTarget.value)}
        />
        <button type="button" className="th-btn th-btn--ghost" disabled={newName.trim() === ""} onClick={add}>
          {t("nativeConfig.form.add")}
        </button>
      </div>
    </div>
  );
}
