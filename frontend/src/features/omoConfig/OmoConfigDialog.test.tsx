import { act, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import { OmoConfigDialog } from "./OmoConfigDialog";
import type { OmoConfigScope } from "./omoConfig";
import type { OmoConfigEditorProps } from "./OmoConfigEditor";

// jsdom cannot run Monaco; a textarea stands in and reports scripted diagnostics.
const editorDouble = vi.hoisted(() => ({ errors: 0, warnings: 0, schema: undefined as unknown }));

vi.mock("./OmoConfigEditor", () => ({
  OmoConfigEditor: ({ value, schema, onChange, onDiagnostics }: OmoConfigEditorProps) => {
    editorDouble.schema = schema;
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

describe("OmoConfigDialog", () => {
  let root: Root;
  let container: HTMLDivElement;
  let fetchMock: ReturnType<typeof vi.fn>;
  let fileContent: string | null;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    editorDouble.errors = 0;
    editorDouble.warnings = 0;
    editorDouble.schema = undefined;
    fileContent = "{\n  // mine\n}\n";
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), window.location.origin);
      if (url.pathname === "/api/omo-config/schema") return jsonResponse({ title: "OmO Configuration" });
      if (url.pathname === "/api/workspaces/ws-1/omo-config") {
        if (init?.method === "PUT") {
          const body = JSON.parse(String(init.body)) as { content: string; revision: string };
          if (body.revision !== (fileContent === null ? "" : "rev-1")) {
            return jsonResponse({ error: "config_changed", code: "config_changed" }, 409);
          }
          fileContent = body.content;
          return jsonResponse({ path: "/p/.omo/omo.jsonc", exists: true, content: body.content, revision: "rev-2" });
        }
        return jsonResponse({
          path: "/p/.omo/omo.jsonc",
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
        <OmoConfigDialog scope={open ? { ...PROJECT } : null} onClose={() => setOpen(false)} />
      </I18nContext.Provider>
    );
  }

  async function settle(): Promise<void> {
    await act(async () => {
      for (let pass = 0; pass < 5; pass += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function mount(): Promise<void> {
    await act(async () => root.render(<Harness />));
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
    return fetchMock.mock.calls.filter((call) => String(call[0]) === "/api/workspaces/ws-1/omo-config").length;
  }

  it("loads once despite a fresh scope object each render, then saves with the read revision", async () => {
    await mount();
    expect(configFetches()).toBe(1);
    expect(editor().value).toBe("{\n  // mine\n}\n");
    expect(editorDouble.schema).toEqual({ title: "OmO Configuration" });
    expect(document.body.textContent).toContain("/p/.omo/omo.jsonc");
    expect(button("Save").disabled).toBe(true);

    type("{ \"categories\": {} }");
    await act(async () => button("Save").click());
    await settle();

    expect(fileContent).toBe("{ \"categories\": {} }");
    expect(document.querySelector(".th-provider-notice")?.textContent).toBe("Saved.");
    expect(button("Save").disabled).toBe(true);
    expect(configFetches()).toBe(2);
  });

  it("starts a missing file from the schema template", async () => {
    fileContent = null;
    await mount();
    expect(editor().value).toContain("\"$schema\"");
    expect(document.body.textContent).toContain("new file");
  });

  it("blocks saving while the editor reports syntax errors", async () => {
    await mount();
    editorDouble.errors = 2;
    type("{ broken");
    expect(button("Save").disabled).toBe(true);
    expect(document.body.textContent).toContain("Fix 2 syntax error(s) to save.");

    editorDouble.errors = 0;
    editorDouble.warnings = 1;
    type("{ \"unknown\": 1 }");
    expect(button("Save").disabled).toBe(false);
    expect(document.body.textContent).toContain("1 schema warning(s)");
  });

  it("offers a reload when the file changed on disk", async () => {
    await mount();
    fileContent = "{ \"changed\": true }";
    fetchMock.mockImplementationOnce(async () =>
      jsonResponse({ error: "config_changed", code: "config_changed" }, 409));
    type("{ \"mine\": true }");
    await act(async () => button("Save").click());
    await settle();
    expect(document.querySelector("[role=alert]")?.textContent).toContain("changed since you opened it");
  });

  it("asks before discarding unsaved edits on close", async () => {
    await mount();
    type("{ \"draft\": true }");
    const close = document.querySelector<HTMLButtonElement>("#th-omo-config-dialog .th-modal-close");
    await act(async () => close?.click());
    await settle();
    const confirm = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((candidate) => candidate.textContent === "Discard");
    expect(confirm).toBeDefined();
  });
});
