import { act, useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import type { ChatHandlers, ProviderServerFrame } from "../../lib/chatWs";
import { ProvidersDialog } from "./ProvidersDialog";

const providerSocket = vi.hoisted(() => {
  let onProviderFrame: ((frame: ProviderServerFrame, connection?: number) => void) | undefined;
  const send = vi.fn(() => true);
  const close = vi.fn();
  const connectChat = (handlers: ChatHandlers) => {
    onProviderFrame = handlers.onProviderFrame;
    handlers.onHello?.("provider-test");
    return { send, close };
  };
  return {
    connectChat,
    send,
    close,
    dispatch: (frame: ProviderServerFrame): void => onProviderFrame?.(frame, 1),
    reset: (): void => {
      onProviderFrame = undefined;
      send.mockClear();
      close.mockClear();
    },
  };
});

vi.mock("../../lib/chatWs", () => ({ connectChat: providerSocket.connectChat }));

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function popupDouble(): {
  readonly popup: Window;
  readonly assign: ReturnType<typeof vi.fn>;
  readonly close: ReturnType<typeof vi.fn>;
} {
  const assign = vi.fn();
  const close = vi.fn();
  const popup = new Proxy(window, {
    get(target, property, receiver) {
      if (property === "closed") return false;
      if (property === "location") return { assign };
      if (property === "close") return close;
      return Reflect.get(target, property, receiver);
    },
    set(target, property, value, receiver) {
      if (property === "opener") return true;
      return Reflect.set(target, property, value, receiver);
    },
  });
  return { popup, assign, close };
}

describe("ProvidersDialog", () => {
  let root: Root;
  let container: HTMLDivElement;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    providerSocket.reset();
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), window.location.origin);
      if (url.pathname === "/api/me/providers") {
        return jsonResponse({
          origin: "omo",
          providers: [{
            id: "openai",
            name: "OpenAI",
            status: { configured: false, source: "" },
            sharedAvailable: false,
            usingSharedKey: false,
          }],
        });
      }
      if (url.pathname === "/api/me/providers/openai/login") {
        return jsonResponse({
          url: "https://auth.example.test/login",
          apiKeyEndpoint: "/api/me/providers/openai/api-key",
        });
      }
      return new Response(null, { status: 204 });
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
        <ProvidersDialog open={open} onClose={() => setOpen(false)} />
      </I18nContext.Provider>
    );
  }

  async function mount(): Promise<void> {
    await act(async () => root.render(<Harness />));
    await settleFetches();
  }

  async function settleFetches(): Promise<void> {
    await act(async () => {
      for (let pass = 0; pass < 3; pass += 1) {
        const responses = fetchMock.mock.results.flatMap((result) =>
          result.type === "return" ? [result.value] : [],
        );
        await Promise.all(responses);
        await Promise.resolve();
      }
    });
  }

  function providerRow(): HTMLLIElement {
    const row = document.querySelector<HTMLLIElement>(".th-provider-row");
    if (row === null) throw new Error("Missing provider row");
    return row;
  }

  function providerRowNamed(name: string): HTMLLIElement {
    const row = [...document.querySelectorAll<HTMLLIElement>(".th-provider-row")]
      .find((candidate) => candidate.querySelector("h3")?.textContent === name);
    if (row === undefined) throw new Error(`Missing provider row ${name}`);
    return row;
  }

  function keyFormToggle(row: HTMLLIElement): HTMLButtonElement {
    const found = row.querySelector<HTMLButtonElement>(".th-provider-actions button[aria-expanded]");
    if (found === null) throw new Error("Missing provider API-key form toggle");
    return found;
  }

  function setInputValue(input: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (setter === undefined) throw new Error("Input value setter is unavailable");
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("shows only the sign-in methods each provider offers", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (new URL(String(input), window.location.origin).pathname !== "/api/me/providers") {
        return new Response(null, { status: 204 });
      }
      return jsonResponse({
        providers: [
          { id: "github-copilot", name: "GitHub Copilot", authType: "oauth", status: { configured: false } },
          { id: "openrouter", name: "OpenRouter", authType: "api_key", status: { configured: false } },
          { id: "anthropic", name: "Anthropic", authType: "oauth", status: { configured: false } },
          { id: "anthropic", name: "Anthropic", authType: "api_key", status: { configured: false } },
          {
            id: "anthropic-subscription",
            name: "Claude Subscription (claude.ai)",
            authType: "api_key",
            status: { configured: false },
          },
        ],
      });
    });
    await mount();

    const actions = [...document.querySelectorAll<HTMLLIElement>(".th-provider-row")].map((row) => [
      row.querySelector("h3")?.textContent,
      [...row.querySelectorAll(".th-provider-actions button")].map((button) => button.getAttribute("aria-label")),
    ]);
    expect(actions).toEqual([
      ["GitHub Copilot", ["Connect"]],
      ["OpenRouter", ["Add API key"]],
      ["Anthropic", ["Add API key"]],
      ["Anthropic Subscription", ["Connect", "Add API key"]],
    ]);
    expect(document.querySelector('.th-provider-actions button[aria-label="Connect"] svg')).not.toBeNull();
    expect(document.querySelector('.th-provider-actions button[aria-label="Add API key"] svg')).not.toBeNull();
  });

  it("labels every action with iconography and a visible name", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (new URL(String(input), window.location.origin).pathname !== "/api/me/providers") {
        return new Response(null, { status: 204 });
      }
      return jsonResponse({
        providers: [
          { id: "github-copilot", name: "GitHub Copilot", authType: "oauth", status: { configured: false } },
          { id: "anthropic", name: "Anthropic", authType: "api_key", status: { configured: false } },
          { id: "openai", name: "OpenAI", authType: "api_key", status: { configured: true } },
        ],
      });
    });
    await mount();
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".th-provider-actions button")];
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual(["Connect", "Add API key", "Add API key", "Disconnect"]);
    for (const button of buttons) {
      expect(button.className).toContain("th-provider-action");
      expect(button.querySelector("svg"), `${button.getAttribute("aria-label")} icon`).not.toBeNull();
      const label = button.querySelector(".th-provider-action-label");
      expect(label?.textContent, `${button.getAttribute("aria-label")} label`).toBe(button.getAttribute("aria-label"));
      expect(button.getAttribute("title")).toBe(button.getAttribute("aria-label"));
    }
    for (const row of document.querySelectorAll(".th-provider-row")) {
      expect(row.querySelector(".th-provider-row-heading .th-provider-actions"), "actions sit in the heading row").not.toBeNull();
    }
  });

  it("clears the API key form after the user-scoped save succeeds", async () => {
    await mount();
    await act(async () => keyFormToggle(providerRow()).click());
    const keyInput = providerRow().querySelector<HTMLInputElement>(".th-provider-key-form input[type=password]");
    if (keyInput === null) throw new Error("Missing provider API key input");
    expect(document.activeElement).toBe(keyInput);
    setInputValue(keyInput, "test-secret-value");
    setInputValue(
      document.querySelector<HTMLInputElement>(".th-provider-key-form input[type=text]")
        ?? (() => { throw new Error("Missing provider region input"); })(),
      "eu-west",
    );

    const saveButton = document.querySelector<HTMLButtonElement>(".th-provider-key-form button[type=submit]");
    if (saveButton === null) throw new Error("Missing provider API-key submit button");
    await act(async () => saveButton.click());
    await settleFetches();

    const request = fetchMock.mock.calls.find((call) =>
      String(call[0]) === "/api/me/providers/openai/api-key",
    );
    expect(request?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ key: "test-secret-value", region: "eu-west" }),
    });
    expect(document.querySelector(".th-provider-key-form input[type=password]")).toBeNull();
    expect(document.body.textContent).not.toContain("test-secret-value");
    expect(providerRow().querySelector(".th-provider-details .th-provider-notice[role=status]")).not.toBeNull();
  });

  it("opens OAuth, answers a provider prompt, and displays login completion", async () => {
    await mount();
    const popup = popupDouble();
    vi.spyOn(window, "open").mockReturnValue(popup.popup);

    const connectButton = providerRow().querySelector<HTMLButtonElement>(".th-provider-actions button");
    if (connectButton === null) throw new Error("Missing provider connect action");
    await act(async () => connectButton.click());
    await settleFetches();
    expect(popup.assign).toHaveBeenCalledExactlyOnceWith("https://auth.example.test/login");

    await act(async () => providerSocket.dispatch({
      type: "provider.prompt",
      provider: "openai",
      requestId: "prompt-1",
      kind: "secret",
      message: "Enter the provider code",
    }));
    const answerInput = providerRow().querySelector<HTMLInputElement>(".th-provider-details .th-provider-prompt input");
    if (answerInput === null) throw new Error("Missing provider prompt answer");
    expect(document.activeElement).toBe(answerInput);
    setInputValue(answerInput, "answer-secret");
    const answerButton = providerRow().querySelector<HTMLButtonElement>(".th-provider-prompt button[type=submit]");
    if (answerButton === null) throw new Error("Missing provider prompt submit action");
    await act(async () => answerButton.click());

    expect(providerSocket.send).toHaveBeenCalledExactlyOnceWith({
      type: "provider.answer",
      requestId: "prompt-1",
      value: "answer-secret",
    });

    await act(async () => providerSocket.dispatch({
      type: "provider.login",
      provider: "openai",
      success: true,
    }));
    await settleFetches();

    expect(providerRow().querySelector(".th-provider-details .th-provider-notice--success[role=status]")).not.toBeNull();
    expect(popup.close).toHaveBeenCalled();
  });

  it("shows only the picked sign-in method's fields and messages in the card", async () => {
    await mount();
    vi.spyOn(window, "open").mockReturnValue(popupDouble().popup);

    await act(async () => keyFormToggle(providerRow()).click());
    expect(providerRow().querySelector(".th-provider-key-form")).not.toBeNull();

    const connectButton = providerRow().querySelector<HTMLButtonElement>('.th-provider-actions button[aria-label="Connect"]');
    if (connectButton === null) throw new Error("Missing provider connect action");
    await act(async () => connectButton.click());
    await settleFetches();
    expect(providerRow().querySelector(".th-provider-key-form")).toBeNull();

    await act(async () => providerSocket.dispatch({ type: "provider.login", provider: "openai", success: true }));
    await settleFetches();
    expect(providerRow().querySelector(".th-provider-notice--success")).not.toBeNull();

    await act(async () => keyFormToggle(providerRow()).click());
    expect(providerRow().querySelector(".th-provider-key-form")).not.toBeNull();
    expect(providerRow().querySelector(".th-provider-notice--success")).toBeNull();
  });

  it("keeps a lower provider's whole sign-in flow inside that provider's card", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), window.location.origin).pathname;
      if (path === "/api/me/providers") {
        return jsonResponse({
          providers: [
            { id: "openai", name: "OpenAI", authType: "oauth", status: { configured: false } },
            { id: "github-copilot", name: "GitHub Copilot", authType: "oauth", status: { configured: false } },
          ],
        });
      }
      if (path === "/api/me/providers/github-copilot/login") {
        return jsonResponse({
          url: "https://auth.example.test/device",
          apiKeyEndpoint: "/api/me/providers/github-copilot/api-key",
          localCallback: true,
        });
      }
      return new Response(null, { status: 204 });
    });
    await mount();
    vi.spyOn(window, "open").mockReturnValue(null);
    const lower = providerRowNamed("GitHub Copilot");
    const connectButton = lower.querySelector<HTMLButtonElement>('.th-provider-actions button[aria-label="Connect"]');
    if (connectButton === null) throw new Error("Missing GitHub Copilot connect action");

    await act(async () => connectButton.click());
    await act(async () => providerSocket.dispatch({
      type: "provider.prompt",
      provider: "github-copilot",
      requestId: "method-1",
      kind: "select",
      message: "Select login method:",
      options: ["Browser login", "Device code"],
    }));
    await settleFetches();

    const details = lower.querySelector(".th-provider-details");
    if (details === null) throw new Error("GitHub Copilot card did not expand");
    expect(details.querySelector(".th-provider-prompt select")).toBe(document.activeElement);
    expect(details.querySelector(".th-provider-signin button")).not.toBeNull();
    expect(details.querySelectorAll(".th-provider-status-note[role=status]")).toHaveLength(2);
    expect(providerRowNamed("OpenAI").querySelector(".th-provider-details")).toBeNull();
    const body = document.querySelector(".th-provider-body");
    if (body === null) throw new Error("Missing provider body");
    for (const child of body.children) {
      expect(child.className, "nothing provider-specific above the list").toBe("th-provider-list");
    }

    await act(async () => providerSocket.dispatch({
      type: "provider.login",
      provider: "github-copilot",
      success: false,
    }));
    await settleFetches();
    expect(lower.querySelector(".th-provider-details .th-provider-notice--failed[role=status]")).not.toBeNull();
    expect(lower.querySelector(".th-provider-prompt")).toBeNull();
    expect(providerRowNamed("OpenAI").querySelector(".th-provider-details")).toBeNull();
  });

  it("answers a prompt raised before the sign-in URL and guides a localhost callback login", async () => {
    await mount();
    const popup = popupDouble();
    const openSpy = vi.spyOn(window, "open").mockReturnValue(popup.popup);
    let resolveLogin: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (new URL(String(input), window.location.origin).pathname === "/api/me/providers/openai/login") {
        return new Promise<Response>((resolve) => { resolveLogin = resolve; });
      }
      return new Response(null, { status: 204 });
    });

    const connectButton = providerRow().querySelector<HTMLButtonElement>(".th-provider-actions button");
    if (connectButton === null) throw new Error("Missing provider connect action");
    await act(async () => connectButton.click());
    await act(async () => providerSocket.dispatch({
      type: "provider.prompt",
      provider: "openai",
      requestId: "method-1",
      kind: "select",
      message: "Select login method:",
      options: ["Browser login", "Copy code login"],
    }));
    const methodSelect = providerRow().querySelector<HTMLSelectElement>(".th-provider-details .th-provider-prompt select");
    if (methodSelect === null) throw new Error("Early provider prompt was not shown");
    expect(document.activeElement).toBe(methodSelect);
    const answerButton = providerRow().querySelector<HTMLButtonElement>(".th-provider-prompt button[type=submit]");
    if (answerButton === null) throw new Error("Missing provider prompt submit action");
    await act(async () => answerButton.click());
    expect(providerSocket.send).toHaveBeenCalledExactlyOnceWith({
      type: "provider.answer",
      requestId: "method-1",
      value: "Browser login",
    });
    expect(document.querySelector(".th-provider-status-note[role=status]")).toBeNull();
    expect(openSpy).not.toHaveBeenCalled();

    resolveLogin(jsonResponse({
      url: "https://auth.example.test/login?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback",
      apiKeyEndpoint: "/api/me/providers/openai/api-key",
      localCallback: true,
    }));
    await settleFetches();

    expect(popup.assign).toHaveBeenCalledExactlyOnceWith(
      "https://auth.example.test/login?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback",
    );
    expect(providerRow().querySelector(".th-provider-details .th-provider-status-note[role=status]")).not.toBeNull();
    expect(document.querySelector(".th-alert--error")).toBeNull();
  });

  it("offers an open-sign-in button when the browser blocks the late popup", async () => {
    await mount();
    const popup = popupDouble();
    const openSpy = vi.spyOn(window, "open").mockReturnValueOnce(null).mockReturnValue(popup.popup);

    const connectButton = providerRow().querySelector<HTMLButtonElement>(".th-provider-actions button");
    if (connectButton === null) throw new Error("Missing provider connect action");
    await act(async () => connectButton.click());
    await settleFetches();
    expect(openSpy).toHaveBeenCalledOnce();
    expect(popup.assign).not.toHaveBeenCalled();
    expect(document.querySelector(".th-alert--error")).toBeNull();

    const openButton = providerRow().querySelector<HTMLButtonElement>(".th-provider-details .th-provider-signin button");
    if (openButton === null) throw new Error("Missing open sign-in action");
    await act(async () => openButton.click());
    expect(popup.assign).toHaveBeenCalledExactlyOnceWith("https://auth.example.test/login");

    await act(async () => providerSocket.dispatch({
      type: "provider.login",
      provider: "openai",
      success: true,
    }));
    await settleFetches();
    expect(document.querySelector(".th-provider-signin")).toBeNull();
    expect(popup.close).toHaveBeenCalled();
  });

  it("keeps the Devin callback-port error after an early failure frame", async () => {
    let resolveLogin: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), window.location.origin).pathname;
      if (path === "/api/me/providers") {
        return jsonResponse({
          providers: [{
            id: "devin",
            name: "Devin",
            authType: "oauth",
            status: { configured: false },
          }],
        });
      }
      if (path === "/api/me/providers/devin/login") {
        return new Promise<Response>((resolve) => { resolveLogin = resolve; });
      }
      return new Response(null, { status: 204 });
    });
    await mount();
    const openSpy = vi.spyOn(window, "open");
    const connectButton = providerRow().querySelector<HTMLButtonElement>(".th-provider-actions button");
    if (connectButton === null) throw new Error("Missing Devin connect action");

    await act(async () => connectButton.click());
    await act(async () => providerSocket.dispatch({
      type: "provider.login",
      provider: "devin",
      success: false,
    }));
    resolveLogin(new Response(JSON.stringify({
      error: "provider callback address is already in use",
      code: "provider_callback_busy",
    }), {
      status: 409,
      headers: { "Content-Type": "application/json" },
    }));
    await settleFetches();

    expect(providerRow().querySelector(".th-provider-details .th-alert--error")?.textContent).toContain(
      "Devin could not start because its local callback port is already in use.",
    );
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("cancels an active login before the user closes the provider dialog", async () => {
    await mount();
    const popup = popupDouble();
    vi.spyOn(window, "open").mockReturnValue(popup.popup);
    const connectButton = providerRow().querySelector<HTMLButtonElement>(".th-provider-actions button");
    if (connectButton === null) throw new Error("Missing provider connect action");
    await act(async () => connectButton.click());
    await settleFetches();

    const closeButton = document.querySelector<HTMLButtonElement>("#th-providers-dialog .th-modal-close");
    if (closeButton === null) throw new Error("Missing provider dialog close button");
    await act(async () => closeButton.click());
    await settleFetches();

    const cancelRequest = fetchMock.mock.calls.find((call) =>
      String(call[0]) === "/api/me/provider-login/cancel",
    );
    expect(cancelRequest?.[1]).toMatchObject({ method: "POST" });
    expect(document.querySelector(".th-modal-overlay")?.getAttribute("aria-hidden")).toBe("true");
    expect(popup.close).toHaveBeenCalled();
  });
});
