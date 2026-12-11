import { act, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import { publishChatModelCatalog, removeChatModelCatalog } from "../../lib/chatModelCatalog";
import type { ModelInfo } from "../../lib/contract/types_gen";
import { OmoConfigDialog } from "./OmoConfigDialog";
import type { OmoConfigScope } from "./omoConfig";
import type { OmoConfigEditorProps } from "./OmoConfigEditor";

const TEST_MODEL_SESSION = "omo-config-test-models";

const editorDouble = vi.hoisted(() => {
  const state: {
    errors: number;
    warnings: number;
    schema: unknown;
    format: "json" | "yaml";
  } = { errors: 0, warnings: 0, schema: undefined, format: "json" };
  return state;
});

export const TEST_SCHEMA = {
  type: "object",
  title: "OmO Configuration",
  properties: {
    models: {
      type: "object",
      additionalProperties: {
        type: "object",
        properties: {
          model: { type: "string" },
          reasoning: { type: "string" },
          reasoningEffort: { type: "string" },
        },
      },
    },
    categories: {
      type: "object",
      additionalProperties: {
        type: "object",
        properties: {
          model: { type: "string" },
          models: { type: "array", items: { type: "string" } },
          variant: { type: "string" },
          fallback_models: { type: "array", items: { type: "string" } },
        },
      },
    },
    agents: {
      type: "object",
      additionalProperties: {
        type: "object",
        properties: {
          description: { type: "string" },
          model: { type: "string" },
          models: { type: "array", items: { type: "string" } },
          temperature: { type: "number" },
          variant: { type: "string" },
        },
      },
    },
    disabled_skills: { type: "array", items: { type: "string" } },
    session_wake: {
      type: "object",
      properties: { same_device: { type: "boolean" }, wake_limit: { type: "integer" } },
    },
    formatOnMutation: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["off", "best-effort", "required"] },
        languages: { type: "object", additionalProperties: { type: "boolean" } },
      },
    },
  },
};

vi.mock("./OmoConfigEditor", () => ({
  OmoConfigEditor: ({ value, schema, format, onChange, onDiagnostics }: OmoConfigEditorProps) => {
    editorDouble.schema = schema;
    editorDouble.format = format;
    return (
      <textarea
        className="th-test-editor"
        value={value}
        onChange={(event) => {
          onChange(event.currentTarget.value);
          onDiagnostics({ errors: editorDouble.errors, warnings: editorDouble.warnings });
        }}
      />
    );
  },
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const PROJECT: OmoConfigScope = { kind: "project", workspaceId: "ws-1", name: "Demo" };
const USER: OmoConfigScope = { kind: "user" };
let scope: OmoConfigScope = PROJECT;
let root: Root;
let container: HTMLDivElement;
let fetchMock: ReturnType<typeof vi.fn>;
let fileContent: string | null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scope = PROJECT;
  editorDouble.errors = 0;
  editorDouble.warnings = 0;
  editorDouble.schema = undefined;
  editorDouble.format = "json";
  fileContent = "{\n}\n";
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/omo-config/schema") return jsonResponse(TEST_SCHEMA);
    if (url.pathname === "/api/workspaces/ws-1/omo-config" || url.pathname === "/api/me/omo-config") {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { content: string; revision: string };
        if (body.revision !== (fileContent === null ? "" : "rev-1")) {
          return jsonResponse({ error: "config_changed", code: "config_changed" }, 409);
        }
        fileContent = body.content;
        return jsonResponse({
          path: url.pathname === "/api/me/omo-config" ? "/home/member/.omo/omo.jsonc" : "/p/.omo/omo.jsonc",
          exists: true,
          content: body.content,
          revision: "rev-2",
        });
      }
      return jsonResponse({
        path: url.pathname === "/api/me/omo-config" ? "/home/member/.omo/omo.jsonc" : "/p/.omo/omo.jsonc",
        exists: fileContent !== null,
        content: fileContent ?? "",
        revision: fileContent === null ? "" : "rev-1",
      });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  window.localStorage.setItem("th-lang", "en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  removeChatModelCatalog(TEST_MODEL_SESSION);
  container.remove();
  document.body.style.overflow = "";
  window.localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Harness(): ReactElement {
  const config = useAppConfig();
  const [open, setOpen] = useState(true);
  return (
    <I18nContext.Provider value={config}>
      <OmoConfigDialog scope={open ? { ...scope } : null} onClose={() => setOpen(false)} />
    </I18nContext.Provider>
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let pass = 0; pass < 5; pass += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount(): Promise<void> {
  await import("./OmoConfigForm");
  await act(async () => root.render(<Harness />));
  await settle();
}

async function openCodeMode(): Promise<void> {
  await act(async () => button("Code").click());
  await settle();
}

async function selectCodeFormat(format: "json" | "yaml"): Promise<void> {
  const select = document.querySelector<HTMLSelectElement>("#th-omo-config-code-format");
  if (select === null) throw new Error("Missing code format control");
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(select, format);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}

function editor(): HTMLTextAreaElement {
  const found = document.querySelector<HTMLTextAreaElement>(".th-test-editor");
  if (found === null) throw new Error("Missing editor");
  return found;
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>("#th-omo-config-dialog button")]
    .find((candidate) => candidate.textContent === label);
  if (found === undefined) throw new Error(`Missing ${label} button`);
  return found;
}

function type(value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  act(() => {
    setter?.call(editor(), value);
    editor().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function configFetches(): number {
  const endpoint = scope.kind === "user" ? "/api/me/omo-config" : "/api/workspaces/ws-1/omo-config";
  return fetchMock.mock.calls.filter((call) => String(call[0]) === endpoint).length;
}

export const configDialogHarness = {
  button,
  configFetches,
  editor,
  getFormat: () => editorDouble.format,
  getSchema: () => editorDouble.schema,
  mount,
  mountUser: async () => {
    scope = USER;
    await mount();
  },
  openCodeMode,
  selectCodeFormat,
  setContent: (content: string | null) => {
    fileContent = content;
  },
  setEditorDiagnostics: (errors: number, warnings: number) => {
    editorDouble.errors = errors;
    editorDouble.warnings = warnings;
  },
  savedContent: () => fileContent,
  setModelCatalog: (models: readonly ModelInfo[]) => publishChatModelCatalog(TEST_MODEL_SESSION, models),
  type,
};
