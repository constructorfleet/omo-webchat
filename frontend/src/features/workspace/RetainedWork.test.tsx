import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import { RetainedWorkModal } from "./RetainedWork";

const cleanItem = {
  record: {
    profile: {
      chatId: "chat-clean",
      generation: "generation-clean",
      workspaceRoot: "/private/alice/project",
      artifactRoot: "/private/alice/runtime",
    },
    owner: "alice",
    status: "ready",
    createdAt: "2026-12-12T10:00:00.000Z",
    updatedAt: "2026-12-14T10:00:00.000Z",
  },
  revision: "revision-clean",
  eligible: true,
  cleanupSafe: true,
  active: false,
  livenessKnown: true,
  reason: "clean terminal generation at baseline",
  reviewEligible: false,
  retired: false,
  bytes: 1536,
};

const dirtyItem = {
  ...cleanItem,
  record: {
    ...cleanItem.record,
    profile: { ...cleanItem.record.profile, chatId: "chat-dirty", generation: "generation-dirty" },
  },
  revision: "revision-dirty",
  eligible: false,
  cleanupSafe: false,
  reason: "worktree contains uncommitted or untracked work",
};

const retiredItem = {
  ...cleanItem,
  record: {
    ...cleanItem.record,
    profile: { ...cleanItem.record.profile, chatId: "chat-retired", generation: "generation-retired" },
  },
  revision: "revision-retired",
  eligible: false,
  cleanupSafe: false,
  reason: "evidence and scripts are retained until expiry",
  reviewEligible: true,
  retired: true,
  retainUntil: "2026-12-20T10:00:00.000Z",
  reviewAfter: "2026-12-10T10:00:00.000Z",
};

const reviewPendingItem = {
  ...cleanItem,
  record: {
    ...cleanItem.record,
    profile: { ...cleanItem.record.profile, chatId: "chat-review-pending", generation: "generation-review-pending" },
  },
  revision: "revision-review-pending",
  eligible: false,
  cleanupSafe: false,
  reviewAfter: "2026-12-25T10:00:00.000Z",
};

const unknownLivenessItem = {
  ...cleanItem,
  record: {
    ...cleanItem.record,
    profile: { ...cleanItem.record.profile, chatId: "chat-liveness-unknown", generation: "generation-liveness-unknown" },
  },
  revision: "revision-liveness-unknown",
  eligible: false,
  active: true,
  livenessKnown: false,
  reason: "session liveness could not be verified",
};

function response(body: unknown, status = 200): Response {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("RetainedWorkModal", () => {
  let container: HTMLDivElement;
  let root: Root;
  let inventory: readonly unknown[];
  let postStatus: number;
  let postCount: number;
  let postBodies: string[];
  let getCount: number;

  function Harness({ onClose = () => undefined }: { readonly onClose?: () => void }): ReactElement {
    const config = useAppConfig();
    return (
      <I18nContext.Provider value={config}>
        <RetainedWorkModal open onClose={onClose} />
      </I18nContext.Provider>
    );
  }

  async function mount(element: ReactElement = <Harness />): Promise<void> {
    await act(async () => { root.render(element); });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  function button(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((item) => item.textContent?.trim() === label);
    if (found === undefined) throw new Error(`Missing button "${label}"`);
    return found;
  }

  function confirmationButton(): HTMLButtonElement {
    const actions = [...document.querySelectorAll<HTMLElement>(".th-confirm-actions")].at(-1);
    const found = actions?.querySelector<HTMLButtonElement>("button:last-child");
    if (found === null || found === undefined) throw new Error("Missing confirmation button");
    return found;
  }

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    inventory = [cleanItem, dirtyItem, retiredItem, reviewPendingItem, unknownLivenessItem];
    postStatus = 204;
    postCount = 0;
    postBodies = [];
    getCount = 0;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), window.location.origin).pathname;
      if (path === "/api/runtime/retained" && init?.method === "GET") {
        getCount += 1;
        return response({ items: inventory });
      }
      if (path === "/api/runtime/retained/chat-clean/cleanup") {
        postCount += 1;
        postBodies.push(String(init?.body));
        if (postStatus === 204) inventory = [];
        else inventory = [{ ...cleanItem, revision: "revision-fresh" }];
        return response(null, postStatus);
      }
      return response({ error: "unexpected request" }, 404);
    }));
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
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.style.removeProperty("color-scheme");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows authorized retained-work facts without paths or owner identity", async () => {
    await mount();

    const dialog = document.querySelector<HTMLElement>("#th-retained-work-dialog");
    expect(dialog?.textContent).toContain("chat-clean");
    expect(dialog?.textContent).toContain("generation-clean");
    expect(dialog?.textContent).toContain("Clean terminal generation at baseline");
    expect(dialog?.textContent).toContain("1.5 KiB");
    expect(dialog?.textContent).toContain("Eligible for review");
    expect(dialog?.textContent).toContain("Review available after");
    expect(dialog?.textContent).not.toContain("/private/alice");
    expect(dialog?.textContent).not.toContain("alice");
    expect(dialog?.textContent).toContain("chat-dirty");
    expect(dialog?.textContent).toContain("chat-retired");
    expect(dialog?.textContent).not.toContain("workspaceRoot");
  });

  it("keeps dirty and unknown-liveness work visible without unsafe cleanup", async () => {
    await mount();

    const row = [...document.querySelectorAll<HTMLElement>("article.th-retained-work-item")]
      .find((item) => item.querySelector("code")?.textContent === "chat-dirty");
    expect(row?.textContent).toContain("uncommitted or untracked work");
    expect(row?.querySelector("button")).toBeNull();

    const unknownLiveness = [...document.querySelectorAll<HTMLElement>("article.th-retained-work-item")]
      .find((item) => item.querySelector("code")?.textContent === "chat-liveness-unknown");
    expect(unknownLiveness?.textContent).toContain("Session liveness could not be verified");
    expect(unknownLiveness?.querySelector("button")).toBeNull();
  });

  it("leaves an active discard untouched when the user cancels", async () => {
    inventory = [{
      ...cleanItem,
      eligible: false,
      active: true,
      reason: "active session requires explicit discard",
    }];
    await mount();

    await act(async () => { button("Stop and discard").click(); });
    expect(document.querySelector(".th-confirm")?.textContent).toContain("generation-clean");
    await act(async () => { button("Cancel").click(); });

    expect(postCount).toBe(0);
  });

  it("removes one eligible generation only after confirmation and refresh", async () => {
    inventory = [cleanItem];
    await mount();

    await act(async () => { button("Clean up").click(); });
    await act(async () => { confirmationButton().click(); });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(postCount).toBe(1);
    expect(getCount).toBe(2);
    expect(document.querySelector("#th-retained-work-list")?.textContent).toContain("No retained work");
  });

  it("requires a fresh confirmation after a stale revision conflict", async () => {
    inventory = [cleanItem];
    postStatus = 409;
    await mount();

    await act(async () => { button("Clean up").click(); });
    await act(async () => { confirmationButton().click(); });
    expect(postCount).toBe(1);
    expect(document.querySelector("[role='alert']")?.textContent).toContain("changed");
    expect(document.querySelector("#th-retained-work-list")?.textContent).toContain("chat-clean");
    const row = [...document.querySelectorAll<HTMLElement>("article.th-retained-work-item")]
      .find((item) => item.querySelector("code")?.textContent === "chat-clean");
    expect(row?.querySelector<HTMLButtonElement>("button")?.disabled).toBe(true);

    postStatus = 204;
    await act(async () => { button("Refresh").click(); });
    await act(async () => { button("Clean up").click(); });
    await act(async () => { confirmationButton().click(); });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(postCount).toBe(2);
    expect(postBodies).toEqual([
      '{"revision":"revision-clean","discard":false}',
      '{"revision":"revision-fresh","discard":false}',
    ]);
    expect(getCount).toBe(3);
    expect(document.querySelector("#th-retained-work-list")?.textContent).toContain("No retained work");
  });
});
