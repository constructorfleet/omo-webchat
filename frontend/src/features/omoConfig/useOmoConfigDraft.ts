import { useCallback, useState } from "react";
import type { OmoConfigDiagnostics } from "./OmoConfigEditor";
import {
  parseOmoConfig,
  stringifyOmoConfig,
} from "./omoConfigFormat";
import type { OmoConfigFormat } from "./omoConfigFormat";

export interface OmoConfigDraft {
  readonly value: string;
  readonly yamlValue: string | null;
  readonly codeFormat: OmoConfigFormat;
  readonly editorMode: "form" | "code";
  readonly yamlChanged: boolean;
  readonly codeErrors: readonly string[];
  readonly diagnostics: OmoConfigDiagnostics;
  readonly activeCode: string;
  readonly formValue: Record<string, unknown>;
  readonly dirty: (baseline: string) => boolean;
  readonly reset: (content: string) => void;
  readonly clear: () => void;
  readonly acceptSaved: (content: string) => void;
  readonly revert: (content: string) => void;
  readonly changeEditorMode: (mode: "form" | "code") => void;
  readonly changeCodeFormat: (format: OmoConfigFormat) => void;
  readonly changeCode: (value: string) => void;
  readonly changeFormValue: (value: Record<string, unknown>) => void;
  readonly setDiagnostics: (diagnostics: OmoConfigDiagnostics) => void;
}

export function useOmoConfigDraft(): OmoConfigDraft {
  const [value, setValue] = useState("");
  const [yamlValue, setYamlValue] = useState<string | null>(null);
  const [codeFormat, setCodeFormat] = useState<OmoConfigFormat>("json");
  const [editorMode, setEditorMode] = useState<"form" | "code">("form");
  const [yamlChanged, setYamlChanged] = useState(false);
  const [codeErrors, setCodeErrors] = useState<readonly string[]>([]);
  const [diagnostics, setDiagnostics] = useState<OmoConfigDiagnostics>({ errors: 0, warnings: 0 });
  const dirty = (baseline: string): boolean =>
    value !== baseline || (codeFormat === "yaml" && yamlChanged);

  const reset = useCallback((content: string): void => {
    const parsed = parseOmoConfig(content, "json");
    setValue(content);
    setYamlValue(null);
    setCodeFormat("json");
    setEditorMode(parsed.value === null ? "code" : "form");
    setYamlChanged(false);
    setCodeErrors(parsed.errors);
    setDiagnostics({ errors: parsed.errors.length, warnings: 0 });
  }, []);

  const clear = (): void => {
    setValue("");
    setYamlValue(null);
    setCodeFormat("json");
    setEditorMode("form");
    setYamlChanged(false);
    setCodeErrors([]);
    setDiagnostics({ errors: 0, warnings: 0 });
  };

  const acceptSaved = (content: string): void => {
    const parsed = parseOmoConfig(content, "json");
    setValue(content);
    setYamlValue(codeFormat === "yaml" && parsed.value !== null
      ? stringifyOmoConfig(parsed.value, "yaml")
      : null);
    setYamlChanged(false);
    setCodeErrors([]);
  };

  const revert = (content: string): void => {
    const parsed = parseOmoConfig(content, "json");
    setValue(content);
    setYamlValue((current) => current !== null && parsed.value !== null
      ? stringifyOmoConfig(parsed.value, "yaml")
      : current);
    setYamlChanged(false);
    setCodeErrors(parsed.errors);
    setDiagnostics({ errors: parsed.errors.length, warnings: 0 });
  };

  const changeEditorMode = (nextMode: "form" | "code"): void => {
    const source = codeFormat === "json" ? value : yamlValue ?? "";
    const parsed = parseOmoConfig(source, codeFormat);
    if (parsed.value === null) {
      setCodeErrors(parsed.errors);
      setDiagnostics({ errors: Math.max(1, parsed.errors.length), warnings: 0 });
      return;
    }
    if (codeFormat === "yaml") {
      setValue(stringifyOmoConfig(parsed.value, "json"));
    }
    setEditorMode(nextMode);
  };

  const changeCodeFormat = (nextFormat: OmoConfigFormat): void => {
    if (nextFormat === codeFormat) return;
    const source = codeFormat === "json" ? value : yamlValue ?? "";
    const parsed = parseOmoConfig(source, codeFormat);
    if (parsed.value === null) {
      setCodeErrors(parsed.errors);
      setDiagnostics({ errors: Math.max(1, parsed.errors.length), warnings: 0 });
      return;
    }
    if (nextFormat === "yaml") {
      setYamlValue(stringifyOmoConfig(parsed.value, "yaml"));
      setYamlChanged(false);
    } else {
      setValue(stringifyOmoConfig(parsed.value, "json"));
      setYamlChanged(false);
    }
    setCodeFormat(nextFormat);
    setCodeErrors([]);
    setDiagnostics({ errors: 0, warnings: 0 });
  };

  const changeCode = (next: string): void => {
    const parsed = parseOmoConfig(next, codeFormat);
    setCodeErrors(parsed.errors);
    if (codeFormat === "json") {
      setValue(next);
      setDiagnostics({ errors: parsed.errors.length, warnings: 0 });
      if (parsed.value !== null) {
        if (yamlValue !== null) setYamlValue(stringifyOmoConfig(parsed.value, "yaml"));
      }
      return;
    }
    setYamlValue(next);
    setYamlChanged(true);
    setDiagnostics({ errors: parsed.errors.length, warnings: 0 });
    if (parsed.value !== null) {
      setValue(stringifyOmoConfig(parsed.value, "json"));
    }
  };

  const changeFormValue = (next: Record<string, unknown>): void => {
    setValue(stringifyOmoConfig(next, "json"));
    if (codeFormat === "yaml") {
      setYamlValue(stringifyOmoConfig(next, "yaml"));
      setYamlChanged(true);
    } else if (yamlValue !== null) setYamlValue(stringifyOmoConfig(next, "yaml"));
    setCodeErrors([]);
    setDiagnostics((current) => ({ errors: 0, warnings: current.warnings }));
  };

  return {
    value,
    yamlValue,
    codeFormat,
    editorMode,
    yamlChanged,
    codeErrors,
    diagnostics,
    activeCode: codeFormat === "json" ? value : yamlValue ?? "",
    formValue: parseOmoConfig(value, "json").value ?? {},
    dirty,
    reset,
    clear,
    acceptSaved,
    revert,
    changeEditorMode,
    changeCodeFormat,
    changeCode,
    changeFormValue,
    setDiagnostics,
  };
}
