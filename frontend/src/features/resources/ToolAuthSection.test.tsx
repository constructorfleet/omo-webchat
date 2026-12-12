import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { ToolAuthSection } from "./ToolAuthSection";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function field(
  name: string,
  kind: string,
  required = true,
): Record<string, unknown> {
  return { name, kind, required, maxBytes: 4096, options: null };
}

const githubState = {
  tool: "github",
  identities: [] as unknown[],
};
const gcloudState = {
  tool: "gcloud",
  identities: [] as unknown[],
};

const catalog = {
  tools: [
    {
      descriptor: {
        id: "github",
        available: true,
        methods: [{
          id: "token",
          interaction: "one-shot",
          fields: [field("token", "secret")],
          multi: false,
        }, {
          id: "device",
          interaction: "interactive",
          fields: [],
          multi: false,
        }],
      },
      state: githubState,
    },
    {
      descriptor: {
        id: "gcloud",
        available: true,
        methods: [{
          id: "oauth",
          interaction: "interactive",
          fields: [field("project", "text")],
          multi: false,
        }],
      },
      state: gcloudState,
    },
  ],
};

describe("ToolAuthSection", () => {
  let root: Root;
  let container: HTMLDivElement;
  let fetchMock: ReturnType<typeof vi.fn>;
  let dirty: boolean[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    dirty = [];
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      if (path === "/api/me/tool-auth") return jsonResponse(catalog);
      if (path === "/api/me/ssh-keys") return jsonResponse({ keys: [] });
      if (path === "/api/me/tool-auth/github/methods/token") {
        return jsonResponse({
          tool: "github",
          identities: [{ key: "default", method: "token", attributes: {} }],
        });
      }
      if (path === "/api/me/tool-auth/github/flows" && init?.method === "POST") {
        return jsonResponse({
          flowId: "github-flow",
          step: {
            kind: "device",
            url: "https://github.com/login/device",
            userCode: "ABCD-1234",
            fields: null,
            pollAfterMs: 250,
            expiresAt: "2026-12-10T12:10:00Z",
          },
        }, 201);
      }
      if (path === "/api/me/tool-auth/github/flows/github-flow") {
        return jsonResponse({ error: "flow_expired", code: "flow_expired" }, 410);
      }
      if (path === "/api/me/tool-auth/gcloud/flows" && init?.method === "POST") {
        return jsonResponse({
          flowId: "flow-1",
          step: {
            kind: "prompt",
            url: "https://accounts.google.com/o/oauth2/auth?state=test",
            fields: [field("code", "secret")],
            pollAfterMs: 0,
            expiresAt: "2026-12-10T12:10:00Z",
          },
        }, 201);
      }
      if (path === "/api/me/tool-auth/gcloud/flows/flow-1" && init?.method === "POST") {
        return jsonResponse({
          kind: "done",
          fields: null,
          pollAfterMs: 0,
          expiresAt: "2026-12-10T12:10:00Z",
        });
      }
      if (path === "/api/me/tool-auth/gcloud/state") {
        return jsonResponse({
          tool: "gcloud",
          identities: [{
            key: "alice@example.com",
            method: "oauth",
            attributes: { identity: "alice@example.com", project: "target-project" },
          }],
        });
      }
      if (path === "/api/me/tool-auth/gcloud/identities" && init?.method === "DELETE") {
        return jsonResponse({ tool: "gcloud", identities: [] });
      }
      throw new Error(`Unexpected request: ${path} ${init?.method ?? "GET"}`);
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render(): Promise<void> {
    await act(async () => {
      root.render(
        <I18nContext.Provider value={{
          lang: "en",
          setLang: () => undefined,
          font: "system",
          setFont: () => undefined,
          fontSize: 14,
          setFontSize: () => undefined,
          t: (key) => key,
        }}>
          <ToolAuthSection active onDirtyChange={(value) => dirty.push(value)} />
        </I18nContext.Provider>,
      );
    });
    await settle();
  }

  it("shows an actionable load error and retry when the tool auth catalog fails", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const path = String(input);
      if (path === "/api/me/tool-auth") return jsonResponse({ error: "temporary_failure" }, 500);
      if (path === "/api/me/ssh-keys") return jsonResponse({ keys: [] });
      throw new Error(`Unexpected request: ${path}`);
    });

    await render();

    expect(container.textContent).toContain("toolAuth.error.genericLoad");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("toolAuth.retry");
    expect(container.textContent).not.toContain("toolAuth.empty");
    const retry = [...container.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "toolAuth.retry");
    expect(retry).toBeDefined();

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/me/tool-auth") return jsonResponse(catalog);
      if (String(input) === "/api/me/ssh-keys") return jsonResponse({ keys: [] });
      throw new Error(`Unexpected request: ${String(input)}`);
    });
    await act(async () => retry?.click());
    await settle();

    expect(container.textContent).toContain("toolAuth.tool.github");
    expect(container.textContent).not.toContain("toolAuth.error.genericLoad");
  });

  it("renders descriptors and submits a secret without returning it to the form", async () => {
    await render();
    expect(container.textContent).toContain("toolAuth.tool.github");
    expect(container.textContent).toContain("toolAuth.tool.gcloud");

    const input = container.querySelector<HTMLInputElement>('input[name="token"]');
    if (!input) throw new Error("Missing token input");
    await act(async () => {
      setInput(input, "github_pat_private");
    });
    const form = input.closest("form");
    if (!form) throw new Error("Missing token form");
    await act(async () => form.requestSubmit());
    await settle();

    const request = fetchMock.mock.calls.find((call) =>
      String(call[0]) === "/api/me/tool-auth/github/methods/token");
    expect(request?.[1]?.body).toBe(JSON.stringify({
      fields: { token: "github_pat_private" },
    }));
    expect(input.value).toBe("");
    expect(container.textContent).toContain("toolAuth.savedGeneric");
    expect(dirty).toContain(true);
    expect(dirty.at(-1)).toBe(false);
  });

  it("completes a prompt flow and disconnects the resulting identity", async () => {
    await render();
    const project = container.querySelector<HTMLInputElement>('input[name="project"]');
    if (!project) throw new Error("Missing project input");
    await act(async () => setInput(project, "target-project"));
    const setup = project.closest("form");
    if (!setup) throw new Error("Missing OAuth form");
    await act(async () => setup.requestSubmit());
    await settle();

    const link = container.querySelector<HTMLAnchorElement>(
      'a[href^="https://accounts.google.com/"]',
    );
    expect(link?.textContent).toBe("toolAuth.openAuthorization");
    const code = container.querySelector<HTMLInputElement>('input[name="code"]');
    if (!code) throw new Error("Missing authorization code input");
    await act(async () => setInput(code, "4/0AX4XfWh-code"));
    const prompt = code.closest("form");
    if (!prompt) throw new Error("Missing prompt form");
    await act(async () => prompt.requestSubmit());
    await settle();

    expect(container.textContent).toContain("alice@example.com");
    const disconnect = [...container.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "toolAuth.disconnect");
    if (!disconnect) throw new Error("Missing disconnect button");
    await act(async () => disconnect.click());
    const confirm = document.querySelector<HTMLButtonElement>(
      ".th-confirm .th-btn--danger",
    );
    if (!confirm) throw new Error("Missing confirmation button");
    await act(async () => confirm.click());
    await settle();

    const removal = fetchMock.mock.calls.find((call) =>
      String(call[0]) === "/api/me/tool-auth/gcloud/identities");
    expect(removal?.[1]?.body).toBe(JSON.stringify({ identity: "alice@example.com" }));
    expect(container.textContent).toContain("toolAuth.notConnected");
  });

  it("shows the GitHub verification code and releases an expired flow", async () => {
    vi.useFakeTimers();
    try {
      await render();
      const method = [...container.querySelectorAll<HTMLDetailsElement>(
        ".th-tool-auth-method",
      )].find((item) => item.textContent?.includes("toolAuth.method.device"));
      const form = method?.querySelector("form");
      if (!form) throw new Error("Missing GitHub device form");
      await act(async () => form.requestSubmit());
      await settle();

      const begin = fetchMock.mock.calls.find((call) =>
        String(call[0]) === "/api/me/tool-auth/github/flows" &&
        call[1]?.method === "POST",
      );
      expect(begin?.[1]?.body).toBe(JSON.stringify({
        method: "device",
        fields: {},
      }));
      expect(container.textContent).toContain("ABCD-1234");
      expect(container.querySelector<HTMLAnchorElement>(
        'a[href="https://github.com/login/device"]',
      )?.textContent).toBe("toolAuth.openAuthorization");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      await settle();

      expect(container.textContent).not.toContain("ABCD-1234");
      expect(container.textContent).toContain("toolAuth.error.expired");
      expect(fetchMock.mock.calls.some((call) =>
        String(call[0]) === "/api/me/tool-auth/github/flows/github-flow",
      )).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype, "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}
