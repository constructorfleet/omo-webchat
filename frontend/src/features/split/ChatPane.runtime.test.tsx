import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthMode } from "../auth/auth";
import type { ProviderDiscoveryState } from "../workspace/workspace";
import { I18nContext } from "../../i18n";
import type { I18nValue } from "../../i18n";
import { NewChatDialog } from "../../components/NewChatDialog";

const i18n = {
  lang: "en",
  setLang: () => undefined,
  font: "system",
  setFont: () => undefined,
  fontSize: 13,
  setFontSize: () => undefined,
  t: (key: string) => key,
} as I18nValue;

const availableProvider: ProviderDiscoveryState = {
  status: "loaded",
  providers: [{ id: "omo", label: "omo", binary: "omo", available: true }],
};

describe("chat pane runtime mode admission", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function renderDialog(authMode: AuthMode = "multi-user", overrides: Partial<React.ComponentProps<typeof NewChatDialog>> = {}) {
    const onCreate = vi.fn();
    act(() => root.render(
      <I18nContext.Provider value={i18n}>
        <NewChatDialog
          open
          providerDiscovery={availableProvider}
          authMode={authMode}
          creating={false}
          onCreate={onCreate}
          onRetryProviders={() => undefined}
          onClose={() => undefined}
          {...overrides}
        />
      </I18nContext.Provider>,
    ));
    return onCreate;
  }

  it("visibly defaults to private isolated work and creates that mode", () => {
    const onCreate = renderDialog();
    const privateMode = document.querySelector<HTMLInputElement>('input[name="chat-mode"][value="isolated"]');
    expect(privateMode?.checked).toBe(true);
    expect(document.body.textContent).toContain("newChat.mode.isolated");
    expect(document.body.textContent).toContain("newChat.mode.isolatedDescription");
    act(() => document.querySelector<HTMLButtonElement>("[data-new-chat-create]")?.click());
    expect(onCreate).toHaveBeenCalledWith("isolated");
  });

  it("makes shared execution deliberate and explains actor-owned execution", () => {
    const onCreate = renderDialog();
    const sharedMode = document.querySelector<HTMLInputElement>('input[name="chat-mode"][value="shared"]');
    act(() => sharedMode?.click());
    expect(sharedMode?.checked).toBe(true);
    expect(document.body.textContent).toContain("newChat.mode.sharedDescription");
    expect(document.body.textContent).toContain("newChat.mode.actorExecution");
    act(() => document.querySelector<HTMLButtonElement>("[data-new-chat-create]")?.click());
    expect(onCreate).toHaveBeenCalledWith("shared");
  });

  it.each(["isolated", "shared"] as const)("does not silently change %s mode in sso-dev", (mode) => {
    const onCreate = renderDialog("sso-dev");
    const choice = document.querySelector<HTMLInputElement>(`input[name="chat-mode"][value="${mode}"]`);
    act(() => choice?.click());
    expect(choice?.checked).toBe(true);
    expect(document.body.textContent).toContain("newChat.requiresMultiUser");
    expect(document.querySelector<HTMLButtonElement>("[data-new-chat-create]")?.disabled).toBe(true);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("keeps the selected mode when the server rejects admission", () => {
    renderDialog("multi-user", { createErrorKey: "newChat.requiresMultiUser" });
    const sharedMode = document.querySelector<HTMLInputElement>('input[name="chat-mode"][value="shared"]');
    act(() => sharedMode?.click());
    expect(sharedMode?.checked).toBe(true);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("newChat.requiresMultiUser");
  });
});
