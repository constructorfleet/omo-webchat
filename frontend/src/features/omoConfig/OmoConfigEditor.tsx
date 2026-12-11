import { useEffect, useState } from "react";
import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/editor/editor.api";
import "./monacoContributions";
import { jsonDefaults } from "monaco-editor/languages/features/json/register";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";
import "monaco-editor/languages/definitions/yaml/register";
import { OMO_SCHEMA_ID } from "./omoConfig";
import type { OmoConfigFormat } from "./omoConfigFormat";

export interface OmoConfigDiagnostics {
  readonly errors: number;
  readonly warnings: number;
}

export interface OmoConfigEditorProps {
  readonly value: string;
  readonly schema: unknown;
  readonly ariaLabel: string;
  readonly format: OmoConfigFormat;
  readonly modelPath?: string;
  readonly onChange: (value: string) => void;
  readonly onDiagnostics: (diagnostics: OmoConfigDiagnostics) => void;
}

// Bundled workers and loader keep Monaco off its default CDN.
self.MonacoEnvironment = {
  getWorker: (_workerId: string, label: string) => (label === "json" ? new JsonWorker() : new EditorWorker()),
};
loader.config({ monaco });

const MODEL_PATH = "omo.jsonc";

function documentTheme(): string {
  return document.documentElement.dataset["theme"] === "light" ? "vs" : "vs-dark";
}

function useDocumentTheme(): string {
  const [theme, setTheme] = useState(documentTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(documentTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

export function OmoConfigEditor({
  value,
  schema,
  ariaLabel,
  format,
  modelPath = MODEL_PATH,
  onChange,
  onDiagnostics,
}: OmoConfigEditorProps) {
  const theme = useDocumentTheme();

  useEffect(() => {
    // Schema findings warn: the vendored schema can trail the installed omo.
    jsonDefaults.setDiagnosticsOptions({
      validate: true,
      allowComments: true,
      trailingCommas: "ignore",
      schemaValidation: "warning",
      enableSchemaRequest: false,
      schemas: schema === null ? [] : [{
        uri: OMO_SCHEMA_ID,
        fileMatch: [MODEL_PATH],
        schema: schema as Record<string, unknown>,
      }],
    });
  }, [schema]);

  return (
    <Editor
      path={modelPath}
      language={format === "json" ? "json" : "yaml"}
      theme={theme}
      value={value}
      onChange={(next) => onChange(next ?? "")}
      onValidate={(markers) => onDiagnostics({
        errors: markers.filter((marker) => marker.severity === monaco.MarkerSeverity.Error).length,
        warnings: markers.filter((marker) => marker.severity === monaco.MarkerSeverity.Warning).length,
      })}
      options={{
        ariaLabel,
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        tabSize: 2,
        fontSize: 13,
        wordWrap: "on",
      }}
    />
  );
}
