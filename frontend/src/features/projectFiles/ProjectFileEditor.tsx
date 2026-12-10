import { useEffect, useState } from "react";
import Editor, { loader } from "@monaco-editor/react";
import * as monaco from "monaco-editor/editor/editor.api";
import "../omoConfig/monacoContributions";
import "monaco-editor/languages/features/json/register";
import "./monacoLanguages";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import JsonWorker from "monaco-editor/language/json/json.worker?worker";

export interface ProjectFileEditorProps {
  /** Unique model path; callers remount per file so each model is disposed. */
  readonly modelPath: string;
  readonly language: string;
  readonly value: string;
  readonly readOnly: boolean;
  readonly ariaLabel: string;
  readonly onChange: (value: string) => void;
}

// Same environment as OmoConfigEditor: bundled workers, no CDN.
self.MonacoEnvironment = {
  getWorker: (_workerId: string, label: string) => (label === "json" ? new JsonWorker() : new EditorWorker()),
};
loader.config({ monaco });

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

export function ProjectFileEditor({ modelPath, language, value, readOnly, ariaLabel, onChange }: ProjectFileEditorProps) {
  const theme = useDocumentTheme();
  return (
    <Editor
      path={modelPath}
      language={language}
      theme={theme}
      value={value}
      onChange={(next) => onChange(next ?? "")}
      options={{
        ariaLabel,
        readOnly,
        domReadOnly: readOnly,
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        tabSize: 2,
        fontSize: 13,
      }}
    />
  );
}
