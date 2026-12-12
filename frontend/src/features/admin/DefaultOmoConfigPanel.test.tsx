import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import { removeChatModelCatalog } from "../../lib/chatModelCatalog";
import { DefaultOmoConfigPanel } from "./DefaultOmoConfigPanel";

const MODEL_SESSION = "default-omo-config";

vi.mock("../omoConfig/omoConfig", async (importOriginal) => {
  const original = await importOriginal<typeof import("../omoConfig/omoConfig")>();
  return { ...original, loadOmoSchema: vi.fn(async () => ({ type: "object", properties: {} })) };
});

vi.mock("../omoConfig/OmoConfigEditor", () => ({
  OmoConfigEditor: ({ value, onChange }: { value: string; onChange: (next: string) => void }) => (
    <textarea
      className="th-test-editor"
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  ),
}));

const savedTemplate = '{\n  // existing\n  "model_profile": "daily"\n}\n';
let current = { exists: true, content: savedTemplate, revision: "rev-1" };
let root: Root;
let container: HTMLDivElement;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function Harness({ onDirtyChange }: { onDirtyChange?: ((dirty: boolean) => void) | undefined }): ReactElement {
  const config = useAppConfig();
  return (
    <I18nContext.Provider value={config}>
      <DefaultOmoConfigPanel onDirtyChange={onDirtyChange} />
    </I18nContext.Provider>
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let pass = 0; pass < 5; pass += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function mount(onDirtyChange?: ((dirty: boolean) => void) | undefined): Promise<void> {
  await Promise.all([import("../omoConfig/OmoConfigForm"), import("../omoConfig/OmoConfigEditor")]);
  await act(async () => root.render(<Harness onDirtyChange={onDirtyChange} />));
  await settle();
  await act(async () => button("Code").click());
  await settle();
}

function editor(): HTMLTextAreaElement {
  const found = document.querySelector<HTMLTextAreaElement>(".th-test-editor");
  if (found === null) throw new Error("Missing editor");
  return found;
}

function setInputValue(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string): void {
  const proto = element instanceof HTMLSelectElement
    ? HTMLSelectElement.prototype
    : element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  act(() => {
    setter?.call(element, value);
    element.dispatchEvent(new Event(element instanceof HTMLTextAreaElement ? "input" : "change", { bubbles: true }));
  });
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>(".th-admin-panel button")]
    .find((candidate) => candidate.textContent === label);
  if (found === undefined) throw new Error(`Missing ${label} button`);
  return found;
}

describe("DefaultOmoConfigPanel", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.localStorage.setItem("th-lang", "en");
    current = { exists: true, content: savedTemplate, revision: "rev-1" };
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path.startsWith("/api/admin/shared-credentials/")) {
        const provider = path.slice("/api/admin/shared-credentials/".length);
        return jsonResponse({
          provider,
          configured: provider === "openai",
          baseUrl: provider === "openai" ? "https://api.openai.com/v1" : "",
          audience: { all: true },
        });
      }
      if (path === "/api/admin/default-omo-config" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as { content: string; revision: string };
        if (body.revision !== current.revision) return jsonResponse({ error: "config_changed", code: "config_changed" }, 409);
        if (body.content.includes("{ invalid")) return jsonResponse({ error: "invalid_config", code: "invalid_config" }, 400);
        current = { exists: true, content: body.content, revision: "rev-2" };
        return jsonResponse(current);
      }
      if (path === "/api/admin/default-omo-config" && init?.method === "DELETE") {
        current = { exists: false, content: "", revision: "" };
        return new Response(null, { status: 204 });
      }
      if (path === "/api/admin/default-omo-config") return jsonResponse(current);
      return new Response(null, { status: 404 });
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    removeChatModelCatalog(MODEL_SESSION);
    container.remove();
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("loads the default config and reports dirty edits", async () => {
    const onDirtyChange = vi.fn();
    await mount(onDirtyChange);
    expect(editor().value).toBe(savedTemplate);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    setInputValue(editor(), '{\n  "model_profile": "custom"\n}\n');
    await settle();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it("applies a shared provider default model profile and saves it with revision", async () => {
    await mount();
    const modelInput = document.querySelector<HTMLInputElement>('input[placeholder="gpt-5.2"]');
    const selects = [...document.querySelectorAll<HTMLSelectElement>(".th-default-provider-row select")];
    if (modelInput === null || selects.length !== 2) throw new Error("Missing provider controls");

    setInputValue(modelInput, "gpt-5.2");
    setInputValue(selects[1]!, "high");
    await act(async () => button("Apply to template").click());
    await settle();

    const parsed = JSON.parse(editor().value) as {
      model_profile: string;
      model_profiles: { default: { models: Array<{ model: string; reasoning: string }> } };
    };
    expect(parsed.model_profile).toBe("default");
    expect(parsed.model_profiles.default.models[0]).toEqual({ model: "openai/gpt-5.2", reasoning: "high" });

    await act(async () => button("Save default config").click());
    await settle();
    expect(container.textContent).toContain("Default user config saved.");
    expect(current.content).toContain("openai/gpt-5.2");
  });

  it("surfaces revision conflicts, then removes the default config", async () => {
    await mount();
    current.revision = "rev-other";
    setInputValue(editor(), '{\n  "model_profile": "conflicting"\n}\n');
    await settle();
    await act(async () => button("Save default config").click());
    await settle();
    expect(container.textContent).toContain("The default config changed on the server.");

    await act(async () => button("Remove default").click());
    await settle();
    await act(async () => button("Remove default").click());
    await settle();
    expect(container.textContent).toContain("Default user config removed.");
    expect(current.exists).toBe(false);
  });
});
