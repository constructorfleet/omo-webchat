import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext, translate } from "../i18n";
import type { I18nValue } from "../i18n";
import { ProjectHooks } from "./ProjectHooks";

interface HookRequest {
  readonly path: string;
  readonly method: string;
  readonly body: unknown;
}

type HookEvent =
  | "SessionStart"
  | "SubagentStart"
  | "SubagentStop"
  | "SessionEnd"
  | "SessionDelete";

type HookType =
  | "Observer"
  | "Guard"
  | "Transformer"
  | "Enricher"
  | "Validator"
  | "Interceptor"
  | "Orchestrator"
  | "Finalizer";

interface CatalogHook {
  readonly id: string;
  readonly enabled: boolean;
  readonly event: HookEvent;
  readonly type: HookType;
}

const hookIds = [
  "fetchDefaultBranch",
  "uncommittedChanges",
  "branchDivergence",
  "recentCommits",
  "dependencyChanges",
  "approval-gate",
  "session-digest",
] as const;

const bundles = [
  {
    value: "off",
    ids: [],
  },
  {
    value: "core",
    ids: ["fetchDefaultBranch", "uncommittedChanges", "branchDivergence"],
  },
  {
    value: "engineering",
    ids: [
      "fetchDefaultBranch",
      "uncommittedChanges",
      "branchDivergence",
      "recentCommits",
      "dependencyChanges",
    ],
  },
  {
    value: "enterprise",
    ids: ["approval-gate", "session-digest"],
  },
] as const;

const additionalBundleIds = [
  "strict-engineering",
  "multi-agent",
  "autonomous",
  "cost-conscious",
  "security",
  "knowledge",
  "observability",
] as const;

const translations: I18nValue = {
  lang: "en",
  setLang: () => undefined,
  font: "system",
  setFont: () => undefined,
  fontSize: 14,
  setFontSize: () => undefined,
  t: (key, vars) => translate("en", key, vars),
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function settingsFor(enabled: readonly string[]) {
  const types: Readonly<Record<string, HookType>> = {
    "approval-gate": "Guard",
    "session-digest": "Finalizer",
  };
  return hookIds.map((id) => ({
    id,
    enabled: enabled.includes(id),
    event: id === "approval-gate" || id === "session-digest" ? "SessionEnd" as const : "SessionStart" as const,
    type: types[id] ?? "Observer",
  }));
}

function catalogFor(
  enabled: readonly string[],
  hooks: readonly CatalogHook[] = settingsFor(enabled),
) {
  return {
    hooks,
    bundles: [
      ...bundles
        .filter((bundle) => bundle.value !== "off")
        .map((bundle) => ({ id: bundle.value, hookIds: [...bundle.ids] })),
      ...additionalBundleIds.map((id) => ({ id, hookIds: [] })),
    ],
    nativeConfigPath: ".senpi/hooks.json",
    rulesPath: ".omo/rules",
  };
}

function makeHookApi(respond: (request: HookRequest) => Response | Promise<Response>) {
  const requests: HookRequest[] = [];
  const fetchMock = Object.assign(vi.fn(async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const path = new URL(String(input), "http://localhost").pathname;
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const request = { path, method: init?.method ?? "GET", body };
    requests.push(request);
    return respond(request);
  }), { requests });
  return fetchMock;
}

async function settle(fetchMock: ReturnType<typeof makeHookApi>): Promise<void> {
  await act(async () => {
    await Promise.all(fetchMock.mock.results.flatMap((result) =>
      result.type === "return" ? [result.value] : [],
    ));
    await Promise.resolve();
  });
}

describe("ProjectHooks", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.removeAttribute("tabindex");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function mount(
    fetchMock: ReturnType<typeof makeHookApi>,
    onOpenOmoConfig: () => void = () => undefined,
    onOpenProjectFiles: () => void = () => undefined,
  ): Promise<void> {
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => {
      root.render(
        <I18nContext.Provider value={translations}>
          <ProjectHooks
            workspaceId="project-1"
            onOpenOmoConfig={onOpenOmoConfig}
            onOpenProjectFiles={onOpenProjectFiles}
          />
        </I18nContext.Provider>,
      );
    });
  }

  function section(): HTMLElement {
    const value = container.querySelector<HTMLElement>('section[aria-labelledby="th-project-hooks"]');
    if (value === null) throw new Error("Missing project hooks section");
    return value;
  }

  it.each(bundles)("saves the $value bundle as one atomic selection", async ({ value, ids }) => {
    const savedSettings = catalogFor(ids);
    const fetchMock = makeHookApi((request) => {
      if (request.method === "GET") return jsonResponse(catalogFor([]));
      if (request.method === "PUT") return jsonResponse(savedSettings);
      return new Response(null, { status: 204 });
    });
    await mount(fetchMock);
    await settle(fetchMock);

    const select = section().querySelector<HTMLSelectElement>("select");
    expect(select).not.toBeNull();
    if (select === null) throw new Error("Missing project hook bundle selector");
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    if (setter === undefined) throw new Error("Missing native select value setter");
    await act(async () => {
      setter.call(select, value);
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle(fetchMock);

    const update = fetchMock.requests.find((request) => request.method === "PUT");
    expect(update).toEqual({
      path: "/api/workspaces/project-1/hooks",
      method: "PUT",
      body: { ids: [...ids] },
    });
    expect(select.value).toBe(value);
    expect(section().querySelectorAll('input[role="switch"]:checked')).toHaveLength(ids.length);
  });

  it("keeps individual hook overrides when a bundle is changed to Custom", async () => {
    let enabled: readonly string[] = [];
    const fetchMock = makeHookApi((request) => {
      if (request.method === "GET") return jsonResponse(catalogFor(enabled));
      const body = request.body as { readonly ids?: readonly string[]; readonly id?: string; readonly enabled?: boolean };
      if (request.method === "PUT") {
        enabled = body.ids ?? [];
        return jsonResponse(catalogFor(enabled));
      }
      if (request.method === "PATCH" && body.id !== undefined) {
        enabled = body.enabled === true
          ? [...new Set([...enabled, body.id])]
          : enabled.filter((id) => id !== body.id);
        return jsonResponse(catalogFor(enabled));
      }
      return jsonResponse(catalogFor(enabled));
    });
    await mount(fetchMock);
    await settle(fetchMock);

    const select = section().querySelector<HTMLSelectElement>("select");
    if (select === null) throw new Error("Missing project hook bundle selector");
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    if (setter === undefined) throw new Error("Missing native select value setter");
    await act(async () => {
      setter.call(select, "enterprise");
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await settle(fetchMock);
    expect(select.value).toBe("enterprise");

    const approvalLabel = [...section().querySelectorAll<HTMLLabelElement>(".th-project-automation-toggle")]
      .find((label) => label.textContent?.includes("Enterprise approval gate"));
    const approvalToggle = approvalLabel?.querySelector<HTMLInputElement>('input[role="switch"]');
    if (approvalToggle === null || approvalToggle === undefined) throw new Error("Missing approval-gate switch");
    await act(async () => approvalToggle.click());
    await settle(fetchMock);

    expect(fetchMock.requests.find((request) => request.method === "PATCH")?.body).toEqual({
      id: "approval-gate",
      enabled: false,
    });
    expect(select.value).toBe("custom");
    expect(approvalToggle.checked).toBe(false);
  });

  it("offers every prebuilt bundle with a localized name", async () => {
    const catalog = catalogFor([]);
    const fetchMock = makeHookApi(() => jsonResponse(catalog));
    await mount(fetchMock);
    await settle(fetchMock);

    const select = section().querySelector<HTMLSelectElement>("select");
    if (select === null) throw new Error("Missing project hook bundle selector");
    const options = new Map([...select.options].map((option) => [option.value, option.textContent]));
    for (const bundle of catalog.bundles) {
      expect(options.has(bundle.id)).toBe(true);
      expect(options.get(bundle.id)).not.toBe(`projects.hooks.bundle.${bundle.id}`);
    }
  });

  it("keeps hook controls unknown while the initial read is pending", async () => {
    let releaseRead: ((response: Response) => void) | undefined;
    const read = new Promise<Response>((resolve) => {
      releaseRead = resolve;
    });
    const fetchMock = makeHookApi(() => read);
    await mount(fetchMock);

    expect(section().querySelector('[role="status"]')).not.toBeNull();
    expect(section().querySelectorAll('input[role="switch"]')).toHaveLength(0);
    const release = releaseRead;
    if (release === undefined) throw new Error("Missing held project hooks response");
    await act(async () => {
      release(jsonResponse(catalogFor([])));
      await read;
      await Promise.resolve();
    });
    await settle(fetchMock);
    expect(section().querySelectorAll('input[role="switch"]')).toHaveLength(hookIds.length);
  });

  it("offers retry after a project hook read fails", async () => {
    let reads = 0;
    const fetchMock = makeHookApi((request) => {
      if (request.method !== "GET") return new Response(null, { status: 204 });
      reads += 1;
      return reads === 1
        ? jsonResponse({ error: "unavailable" }, 500)
        : jsonResponse(catalogFor([]));
    });
    await mount(fetchMock);
    await settle(fetchMock);

    const alert = section().querySelector<HTMLElement>('[role="alert"]');
    expect(alert).not.toBeNull();
    const retry = alert?.querySelector<HTMLButtonElement>("button");
    expect(retry).not.toBeNull();
    if (retry === null || retry === undefined) throw new Error("Missing project hook retry action");
    await act(async () => retry.click());
    await settle(fetchMock);

    expect(reads).toBe(2);
    expect(section().querySelector('[role="alert"]')).toBeNull();
    expect(section().querySelectorAll('input[role="switch"]')).toHaveLength(hookIds.length);
  });

  it("shows the localized Enterprise approval gate label and description", async () => {
    const fetchMock = makeHookApi((request) => request.method === "GET"
      ? jsonResponse(catalogFor(["approval-gate"], [{
        id: "approval-gate",
        enabled: true,
        event: "SessionEnd",
        type: "Guard",
      }]))
      : new Response(null, { status: 204 }));
    await mount(fetchMock);
    await settle(fetchMock);

    const label = section().querySelector(".th-project-automation-label");
    expect(label?.textContent).not.toContain("projects.hooks.approval-gate");
    expect(label?.textContent).not.toContain("projects.hooks.approval-gate.description");
  });

  it("groups project hooks under all five lifecycle events", async () => {
    const hooks: readonly CatalogHook[] = [
      { id: "fetchDefaultBranch", enabled: true, event: "SessionStart", type: "Observer" },
      { id: "context-slice", enabled: true, event: "SubagentStart", type: "Enricher" },
      { id: "quality-gate", enabled: true, event: "SubagentStop", type: "Validator" },
      { id: "approval-gate", enabled: true, event: "SessionEnd", type: "Guard" },
      { id: "reference-integrity", enabled: true, event: "SessionDelete", type: "Guard" },
    ];
    const fetchMock = makeHookApi(() => jsonResponse(catalogFor(
      hooks.map((hook) => hook.id),
      hooks,
    )));
    await mount(fetchMock);
    await settle(fetchMock);

    const headings = [...section().querySelectorAll(".th-project-automation-event-heading")]
      .map((heading) => heading.textContent);
    expect(headings).toHaveLength(5);
    expect(headings.every((heading) => heading !== null && !heading.startsWith("projects.hooks.event."))).toBe(true);
    expect(section().querySelectorAll('input[role="switch"]')).toHaveLength(5);
  });

  it("shows a localized type badge for every hook behavior type", async () => {
    const hooks: readonly CatalogHook[] = [
      { id: "provider-healthcheck", enabled: true, event: "SessionStart", type: "Observer" },
      { id: "task-lease", enabled: true, event: "SessionStart", type: "Guard" },
      { id: "context-bootstrap", enabled: true, event: "SessionStart", type: "Enricher" },
      { id: "worktree-init", enabled: true, event: "SessionStart", type: "Orchestrator" },
      { id: "task-contract", enabled: true, event: "SubagentStart", type: "Transformer" },
      { id: "permission-scope", enabled: true, event: "SubagentStart", type: "Interceptor" },
      { id: "quality-gate", enabled: true, event: "SubagentStop", type: "Validator" },
      { id: "session-digest", enabled: true, event: "SessionEnd", type: "Finalizer" },
    ];
    const fetchMock = makeHookApi(() => jsonResponse(catalogFor(
      hooks.map((hook) => hook.id),
      hooks,
    )));
    await mount(fetchMock);
    await settle(fetchMock);

    const badges = [...section().querySelectorAll<HTMLElement>(".th-project-automation-type")];
    expect(badges.map((badge) => badge.textContent)).toEqual(
      hooks.map((hook) => translate("en", `projects.hooks.type.${hook.type}`)),
    );
    const switches = [...section().querySelectorAll<HTMLInputElement>('input[role="switch"]')];
    expect(switches.map((input) => input.getAttribute("aria-label"))).toEqual(
      hooks.map((hook) =>
        `${translate("en", `projects.hooks.${hook.id}`)} (${translate("en", `projects.hooks.type.${hook.type}`)})`,
      ),
    );
    for (let index = 0; index < switches.length; index += 1) {
      const descriptionId = switches[index]?.getAttribute("aria-describedby");
      expect(descriptionId).not.toBeNull();
      expect(document.getElementById(descriptionId ?? "")?.textContent).toBe(
        translate("en", `projects.hooks.${hooks[index]?.id}.description`),
      );
    }
    for (const hook of hooks) {
      const key = `projects.hooks.type.${hook.type}`;
      expect(translate("en", key)).not.toBe(key);
      expect(translate("ko", key)).not.toBe(key);
    }
  });

  it("routes advanced project hooks to native OmO configuration", async () => {
    const fetchMock = makeHookApi(() => jsonResponse(catalogFor([])));
    const onOpenOmoConfig = vi.fn();
    await mount(fetchMock, onOpenOmoConfig);
    await settle(fetchMock);

    const openConfig = section().querySelector<HTMLButtonElement>('button[aria-controls="th-omo-config-dialog"]');
    expect(openConfig).not.toBeNull();
    if (openConfig === null) throw new Error("Missing native OmO configuration action");
    await act(async () => openConfig.click());

    expect(onOpenOmoConfig).toHaveBeenCalledTimes(1);
  });

  it("shows native hook and rule paths and opens the project file editor", async () => {
    const fetchMock = makeHookApi(() => jsonResponse(catalogFor([])));
    const onOpenProjectFiles = vi.fn();
    await mount(fetchMock, () => undefined, onOpenProjectFiles);
    await settle(fetchMock);

    expect(section().textContent).toContain(".senpi/hooks.json");
    expect(section().textContent).toContain(".omo/rules");
    const openFiles = [...section().querySelectorAll("button")]
      .find((button) => button.textContent?.includes("Open project files"));
    expect(openFiles).not.toBeUndefined();
    if (openFiles === undefined) throw new Error("Missing native hook and rule editor action");
    await act(async () => openFiles.click());
    await settle(fetchMock);

    expect(fetchMock.requests.find((request) => request.method === "PUT")).toEqual({
      path: "/api/workspaces/project-1/hooks",
      method: "PUT",
      body: { ids: [] },
    });
    expect(onOpenProjectFiles).toHaveBeenCalledTimes(1);
  });

  it("imports Webchat settings from the native project hook file", async () => {
    const imported = catalogFor(["fetchDefaultBranch"]);
    const fetchMock = makeHookApi((request) => {
      if (request.method === "GET") return jsonResponse(catalogFor([]));
      if (request.method === "POST" && request.path === "/api/workspaces/project-1/hooks/import") {
        return jsonResponse(imported);
      }
      return jsonResponse(catalogFor([]));
    });
    await mount(fetchMock);
    await settle(fetchMock);

    const importSettings = [...section().querySelectorAll("button")]
      .find((button) => button.textContent?.includes("Import Webchat settings"));
    expect(importSettings).not.toBeUndefined();
    if (importSettings === undefined) throw new Error("Missing Webchat settings import action");
    await act(async () => importSettings.click());
    await settle(fetchMock);

    expect(fetchMock.requests.find((request) =>
      request.method === "POST" && request.path.endsWith("/hooks/import"))).toEqual({
      path: "/api/workspaces/project-1/hooks/import",
      method: "POST",
      body: null,
    });
    expect(section().querySelector<HTMLInputElement>('input[role="switch"]')?.checked).toBe(true);
  });

  it("restores keyboard focus when the disabled import action loses focus", async () => {
    let releaseImport: ((response: Response) => void) | undefined;
    const importResponse = new Promise<Response>((resolve) => {
      releaseImport = resolve;
    });
    const fetchMock = makeHookApi((request) => {
      if (request.method === "GET") return jsonResponse(catalogFor([]));
      if (request.method === "POST" && request.path.endsWith("/hooks/import")) return importResponse;
      return jsonResponse(catalogFor([]));
    });
    await mount(fetchMock);
    await settle(fetchMock);

    const importSettings = [...section().querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent?.includes("Import Webchat settings"));
    if (importSettings === undefined) throw new Error("Missing Webchat settings import action");
    importSettings.focus();
    expect(document.activeElement).toBe(importSettings);

    await act(async () => {
      importSettings.click();
      await Promise.resolve();
    });
    expect(importSettings.disabled).toBe(true);
    document.body.tabIndex = -1;
    document.body.focus();
    expect(document.activeElement).toBe(document.body);

    const release = releaseImport;
    if (release === undefined) throw new Error("Missing held Webchat import response");
    await act(async () => {
      release(jsonResponse(catalogFor(["fetchDefaultBranch"])));
      await importResponse;
      await Promise.resolve();
    });

    expect(importSettings.disabled).toBe(false);
    expect(document.activeElement).toBe(importSettings);
  });

  it("keeps native OmO configuration available when project checks fail to load", async () => {
    const fetchMock = makeHookApi(() => jsonResponse({ error: "unavailable" }, 500));
    const onOpenOmoConfig = vi.fn();
    await mount(fetchMock, onOpenOmoConfig);
    await settle(fetchMock);

    const sectionElement = section();
    expect(sectionElement.querySelector('[role="alert"]')).not.toBeNull();
    const openConfig = sectionElement.querySelector<HTMLButtonElement>('button[aria-controls="th-omo-config-dialog"]');
    expect(openConfig).not.toBeNull();
    if (openConfig === null) throw new Error("Missing native OmO configuration action");
    await act(async () => openConfig.click());

    expect(onOpenOmoConfig).toHaveBeenCalledTimes(1);
  });

  it("keeps the saved switch state when a project hook save fails", async () => {
    const fetchMock = makeHookApi((request) => {
      if (request.method === "GET") return jsonResponse(catalogFor(["fetchDefaultBranch"]));
      if (request.method === "PATCH") return jsonResponse({ error: "unavailable" }, 500);
      return new Response(null, { status: 204 });
    });
    await mount(fetchMock);
    await settle(fetchMock);
    const toggle = section().querySelector<HTMLInputElement>('input[role="switch"]');
    if (toggle === null) throw new Error("Missing project hook switch");
    expect(toggle.checked).toBe(true);

    await act(async () => toggle.click());
    await settle(fetchMock);

    const patch = fetchMock.requests.find((request) => request.method === "PATCH");
    expect(patch).toEqual({
      path: "/api/workspaces/project-1/hooks",
      method: "PATCH",
      body: { id: "fetchDefaultBranch", enabled: false },
    });
    expect(toggle.checked).toBe(true);
    expect(section().querySelector('[role="alert"]')).not.toBeNull();
  });
});
