import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import { ToolAuthSection } from "./ToolAuthSection";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("ToolAuthSection", () => {
  let root: Root;
  let container: HTMLDivElement;
  let fetchMock: ReturnType<typeof vi.fn>;
  let configured: boolean;
  let giteaAccounts: unknown[];
  let dirty: boolean[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    configured = false;
    giteaAccounts = [];
    dirty = [];
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input);
      const method = init?.method ?? "GET";
      if (path === "/api/me/ssh-keys") {
        return jsonResponse({ keys: [{
          name: "id_ed25519", type: "ssh-ed25519", fingerprint: "SHA256:test", publicKey: "ssh-ed25519 test",
        }] });
      }
      if (path === "/api/me/tool-auth/gitea") {
        if (method === "PUT") {
          giteaAccounts = [{
            host: "https://gitea.example.com", user: "alice", active: true,
            method: "httpsign", credentialAvailable: true,
          }];
        } else if (method === "DELETE") {
          giteaAccounts = [];
        }
        return jsonResponse({ tool: "gitea", accounts: giteaAccounts });
      }
      if (method === "PUT") configured = true;
      if (method === "DELETE") {
        configured = false;
        return new Response(null, { status: 204 });
      }
      return jsonResponse({ tool: "github", configured });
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
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function Harness() {
    const config = useAppConfig();
    return (
      <I18nContext.Provider value={config}>
        <ToolAuthSection active onDirtyChange={(value) => dirty.push(value)} />
      </I18nContext.Provider>
    );
  }

  async function settle(): Promise<void> {
    await act(async () => {
      for (let pass = 0; pass < 4; pass += 1) {
        await Promise.all(fetchMock.mock.results.flatMap((result) => (result.type === "return" ? [result.value] : [])));
        await Promise.resolve();
      }
    });
  }

  function button(text: string): HTMLButtonElement {
    const found = buttons(text)[0];
    if (found === undefined) throw new Error(`Missing button ${text}`);
    return found;
  }

  function buttons(text: string): HTMLButtonElement[] {
    return [...document.querySelectorAll<HTMLButtonElement>("button")].filter((item) => item.textContent === text);
  }

  function tokenInput(): HTMLInputElement {
    const found = document.querySelector<HTMLInputElement>('input[type="password"]');
    if (found === null) throw new Error("Missing GitHub token input");
    return found;
  }

  function typeToken(value: string): void {
    const input = tokenInput();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter === undefined) throw new Error("value setter unavailable");
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("saves and removes a GitHub token without rendering it", async () => {
    await act(async () => root.render(<Harness />));
    await settle();
    expect(document.querySelector(".th-admin-badge")?.textContent).toBe("Not configured");

    const secret = "github_pat_private_marker_0123456789";
    typeToken(secret);
    expect(dirty.at(-1)).toBe(true);
    await act(async () => button("Connect GitHub").click());
    await settle();

    const saved = fetchMock.mock.calls.find((call) => call[1]?.method === "PUT");
    expect(saved?.[1]?.body).toBe(JSON.stringify({ credential: secret }));
    expect(document.body.textContent).not.toContain(secret);
    expect(tokenInput().value).toBe("");
    expect(document.querySelector(".th-admin-badge")?.textContent).toBe("Configured");
    expect(dirty.at(-1)).toBe(false);

    await act(async () => button("Disconnect GitHub").click());
    const confirm = buttons("Disconnect GitHub").at(-1);
    if (confirm === undefined) throw new Error("Missing disconnect confirmation");
    await act(async () => confirm.click());
    await settle();
    expect(fetchMock.mock.calls.some((call) => call[1]?.method === "DELETE")).toBe(true);
    expect(document.querySelector(".th-admin-badge")?.textContent).toBe("Not configured");
  });

  it("connects and removes Gitea SSH authentication with a managed key", async () => {
    await act(async () => root.render(<Harness />));
    await settle();

    const host = document.querySelector<HTMLInputElement>('input[type="url"]');
    if (host === null) throw new Error("Missing Gitea host input");
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter === undefined) throw new Error("value setter unavailable");
    act(() => {
      setter.call(host, "https://gitea.example.com");
      host.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(dirty.at(-1)).toBe(true);
    await act(async () => button("Connect Gitea with SSH").click());
    await settle();

    const saved = fetchMock.mock.calls.find((call) =>
      String(call[0]) === "/api/me/tool-auth/gitea" && call[1]?.method === "PUT");
    expect(saved?.[1]?.body).toBe(JSON.stringify({
      host: "https://gitea.example.com", keyName: "id_ed25519",
    }));
    expect(document.body.textContent).toContain("alice");
    expect(document.body.textContent).toContain("https://gitea.example.com");

    await act(async () => button("Disconnect").click());
    const confirm = buttons("Disconnect").at(-1);
    if (confirm === undefined) throw new Error("Missing Gitea disconnect confirmation");
    await act(async () => confirm.click());
    await settle();

    const removed = fetchMock.mock.calls.find((call) =>
      String(call[0]) === "/api/me/tool-auth/gitea" && call[1]?.method === "DELETE");
    expect(removed?.[1]?.body).toBe(JSON.stringify({
      host: "https://gitea.example.com", user: "alice",
    }));
  });
});
