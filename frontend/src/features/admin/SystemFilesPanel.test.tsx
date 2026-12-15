import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import type { AuthUser } from "../auth/auth";
import type { ProjectFileEditorProps } from "../projectFiles/ProjectFileEditor";
import { i18n } from "../terminal/fileBrowserTestSupport";
import { AdminConsoleDialog } from "./AdminConsoleDialog";

// jsdom cannot run Monaco; a textarea stands in.
vi.mock("../projectFiles/ProjectFileEditor", () => ({
  ProjectFileEditor: (props: ProjectFileEditorProps) => (
    <textarea className="th-test-editor" value={props.value} onChange={(event) => props.onChange(event.currentTarget.value)} />
  ),
}));

const admin: AuthUser = { userId: "admin-1", displayName: "Ada", admin: true, mode: "sso-dev" };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const TREE: Readonly<Record<string, unknown>> = {
  "/": { path: "/", parent: null, entries: [{ name: "etc", isDir: true, size: 0, modTime: "" }, { name: "motd", isDir: false, size: 5, modTime: "" }] },
  "/etc": { path: "/etc", parent: "/", entries: [] },
};

describe("AdminConsoleDialog system files tab", () => {
  let root: Root;
  let container: HTMLDivElement;
  let requests: { readonly method: string; readonly url: URL; readonly body: string }[];
  let listStatus: number;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    requests = [];
    listStatus = 200;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), window.location.origin);
      const method = init?.method ?? "GET";
      requests.push({ method, url, body: typeof init?.body === "string" ? init.body : "" });
      switch (url.pathname) {
        case "/api/admin/fs/list":
          return listStatus === 200 ? json(TREE[url.searchParams.get("path") || "/"]) : json({ error: "permission denied" }, listStatus);
        case "/api/admin/fs/read":
          return json({ content: "hello", size: 5 });
        case "/api/admin/fs/write":
        case "/api/admin/fs/entry":
          return new Response(null, { status: 204 });
        case "/api/admin/fs/mkdir":
          return json({ path: "/srv" }, 201);
        default:
          return json([]);
      }
    }));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.style.overflow = "";
    vi.unstubAllGlobals();
  });

  async function settle(): Promise<void> {
    await act(async () => {
      for (let pass = 0; pass < 5; pass += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function openFilesTab(): Promise<void> {
    await act(async () => root.render(
      <I18nContext.Provider value={i18n}>
        <AdminConsoleDialog open onClose={() => undefined} user={admin} />
      </I18nContext.Provider>,
    ));
    const tab = document.querySelector<HTMLButtonElement>("#th-admin-tab-files");
    if (tab === null) throw new Error("Missing files tab");
    expect(tab.textContent).toBe("System files");
    await act(async () => tab.click());
    await settle();
  }

  function button(label: string): HTMLButtonElement {
    const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent === label || candidate.getAttribute("aria-label") === label);
    if (found === undefined) throw new Error(`Missing button ${label}`);
    return found;
  }

  async function click(element: HTMLElement): Promise<void> {
    await act(async () => element.click());
    await settle();
  }

  async function answer(confirmed: boolean): Promise<void> {
    const actions = document.querySelector(".th-confirm-actions");
    const choice = confirmed ? actions?.lastElementChild : actions?.firstElementChild;
    if (!(choice instanceof HTMLButtonElement)) throw new Error("Missing confirmation");
    await click(choice);
  }

  const mutations = (): string[] => requests.filter((request) => request.method !== "GET").map((request) => `${request.method} ${request.url.pathname}${request.url.search}`);

  it("labels the tab system-wide and always shows the absolute folder", async () => {
    await openFilesTab();
    expect(document.querySelector(".th-admin-files-warning")?.textContent).toContain("System-wide");
    expect(document.querySelector(".th-pfiles-toolbar-path")?.textContent).toBe("/");
    await click(document.querySelector<HTMLElement>('[data-th-tree-path="/etc"]') ?? container);
    expect(document.querySelector(".th-pfiles-toolbar-path")?.textContent).toBe("/etc");
  });

  it("asks before writing, creating a folder, and deleting", async () => {
    await openFilesTab();
    await click(document.querySelector<HTMLElement>('[data-th-tree-path="/motd"]') ?? container);
    const editor = document.querySelector<HTMLTextAreaElement>(".th-test-editor");
    if (editor === null) throw new Error("Missing editor");
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    act(() => {
      setter?.call(editor, "changed");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Save"));
    expect(document.querySelector(".th-confirm-message")?.textContent).toContain("/motd");
    await answer(false);
    expect(mutations()).toEqual([]);
    await click(button("Save"));
    await answer(true);
    expect(mutations()).toEqual(["POST /api/admin/fs/write?path=%2Fmotd"]);

    await click(button("New folder"));
    const input = document.querySelector<HTMLInputElement>(".th-pfiles-folder-input");
    if (input === null) throw new Error("Missing folder name");
    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    act(() => {
      inputSetter?.call(input, "srv");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button("Create"));
    expect(document.querySelector(".th-confirm-message")?.textContent).toContain("/srv");
    await answer(true);
    expect(mutations()).toContain("POST /api/admin/fs/mkdir");
    expect(requests.find((request) => request.url.pathname === "/api/admin/fs/mkdir")?.body).toBe('{"path":"/","name":"srv"}');

    await click(document.querySelector<HTMLElement>('[data-th-tree-path="/etc"]') ?? container);
    await click(button("Delete folder"));
    await answer(false);
    expect(mutations().some((mutation) => mutation.startsWith("DELETE"))).toBe(false);
    await click(button("Delete folder"));
    await answer(true);
    expect(mutations()).toContain("DELETE /api/admin/fs/entry?path=%2Fetc");
  });

  it("shows the server's refusal when listing fails", async () => {
    listStatus = 403;
    await openFilesTab();
    expect(document.querySelector(".th-pfiles-status--error")?.textContent).toContain("permission denied");
  });
});
