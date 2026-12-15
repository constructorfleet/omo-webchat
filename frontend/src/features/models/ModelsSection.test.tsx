import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import { publishChatModelCatalog, removeChatModelCatalog } from "../../lib/chatModelCatalog";
import { readExcludedModels } from "./modelExclusions";
import { ModelsSection } from "./ModelsSection";

const initialContent = `{
  // personal overrides
  "exclude_models": ["openai/gpt-4o", "claude-fable-*"]
}
`;

interface SaveBody {
  readonly content: string;
  readonly revision: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function Harness(): ReactElement {
  const config = useAppConfig();
  return (
    <I18nContext.Provider value={config}>
      <ModelsSection />
    </I18nContext.Provider>
  );
}

describe("ModelsSection", () => {
  let container: HTMLDivElement;
  let root: Root;
  let content: string;
  let revision: number;
  let saves: SaveBody[];
  let conflictNextSave: boolean;

  async function mount(): Promise<void> {
    await act(async () => { root.render(<Harness />); });
    await act(async () => { await Promise.resolve(); });
  }

  function switchFor(key: string): HTMLButtonElement {
    const found = container.querySelector<HTMLButtonElement>(`button[role="switch"][aria-label="Enable ${key}"]`);
    if (found === null) throw new Error(`Missing switch for ${key}`);
    return found;
  }

  function listedKeys(): string[] {
    return [...container.querySelectorAll(".th-models-key")].map((node) => node.textContent ?? "");
  }

  async function changeValue(element: HTMLInputElement | HTMLSelectElement, value: string, event: string): Promise<void> {
    const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
      element.dispatchEvent(new Event(event, { bubbles: true }));
    });
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.localStorage.setItem("th-lang", "en");
    content = initialContent;
    revision = 1;
    saves = [];
    conflictNextSave = false;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), window.location.origin).pathname;
      if (path !== "/api/me/omo-config") return jsonResponse({ error: "not_found" }, 404);
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as SaveBody;
        saves.push(body);
        if (conflictNextSave || body.revision !== `rev-${revision}`) {
          return jsonResponse({ error: "config_changed", code: "config_changed" }, 409);
        }
        content = body.content;
        revision += 1;
      }
      return jsonResponse({ path: "/home/member/.omo/omo.jsonc", exists: true, content, revision: `rev-${revision}` });
    }));
    publishChatModelCatalog("chat-1", [
      { provider: "openai", modelId: "gpt-4o", name: "GPT-4o" },
      { provider: "openai", modelId: "gpt-5.1", name: "GPT-5.1" },
      { provider: "anthropic", modelId: "claude-fable-5", name: "Fable 5" },
      { provider: "anthropic", modelId: "claude-opus-5", name: "Opus 5" },
    ]);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    removeChatModelCatalog("chat-1");
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows each model's state and locks models a pattern excludes", async () => {
    await mount();

    expect(container.textContent).toContain("/home/member/.omo/omo.jsonc");
    expect(listedKeys()).toEqual([
      "anthropic/claude-fable-5",
      "anthropic/claude-opus-5",
      "openai/gpt-4o",
      "openai/gpt-5.1",
    ]);
    expect(switchFor("openai/gpt-4o").getAttribute("aria-checked")).toBe("false");
    expect(switchFor("openai/gpt-5.1").getAttribute("aria-checked")).toBe("true");
    expect(switchFor("anthropic/claude-fable-5").disabled).toBe(true);
    expect(container.textContent).toContain("Excluded by pattern claude-fable-*");
  });

  it("filters by provider and by model id or name", async () => {
    await mount();
    const provider = container.querySelector<HTMLSelectElement>('select[aria-label="Provider"]');
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Filter models"]');
    if (provider === null || search === null) throw new Error("Missing filters");
    expect([...provider.options].map((option) => option.textContent)).toEqual(["All providers", "anthropic", "openai"]);

    await changeValue(provider, "openai", "change");
    expect(listedKeys()).toEqual(["openai/gpt-4o", "openai/gpt-5.1"]);

    await changeValue(search, "5.1", "input");
    expect(listedKeys()).toEqual(["openai/gpt-5.1"]);

    await changeValue(provider, "", "change");
    await changeValue(search, "opus", "input");
    expect(listedKeys()).toEqual(["anthropic/claude-opus-5"]);

    await changeValue(search, "nothing-like-this", "input");
    expect(listedKeys()).toEqual([]);
    expect(container.textContent).toContain("No models match the filter.");
  });

  it("writes exclude_models when a model is turned off and back on", async () => {
    await mount();

    await act(async () => { switchFor("openai/gpt-5.1").click(); });
    expect(saves).toHaveLength(1);
    expect(saves[0]?.revision).toBe("rev-1");
    expect(content).toContain("// personal overrides");
    expect(readExcludedModels(content)).toEqual(["openai/gpt-4o", "claude-fable-*", "openai/gpt-5.1"]);
    expect(switchFor("openai/gpt-5.1").getAttribute("aria-checked")).toBe("false");

    await act(async () => { switchFor("openai/gpt-4o").click(); });
    expect(saves[1]?.revision).toBe("rev-2");
    expect(readExcludedModels(content)).toEqual(["claude-fable-*", "openai/gpt-5.1"]);
    expect(switchFor("openai/gpt-4o").getAttribute("aria-checked")).toBe("true");
  });

  it("reports a conflicting edit and reloads the file on request", async () => {
    await mount();
    conflictNextSave = true;

    await act(async () => { switchFor("anthropic/claude-opus-5").click(); });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("The file changed since you opened it");
    expect(switchFor("anthropic/claude-opus-5").getAttribute("aria-checked")).toBe("true");

    conflictNextSave = false;
    content = '{ "exclude_models": ["anthropic/claude-opus-5"] }';
    revision = 7;
    const reload = [...container.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Reload from disk");
    await act(async () => { reload?.click(); });
    await act(async () => { await Promise.resolve(); });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(switchFor("anthropic/claude-opus-5").getAttribute("aria-checked")).toBe("false");
  });
});
