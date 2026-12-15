import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { i18n } from "../terminal/fileBrowserTestSupport";
import type { FsEntry } from "../terminal/terminal";
import { HomeFilesDialog } from "./HomeFilesDialog";

const HOME = "/home/omo/omo-u-me";

function entry(name: string, isDir = false, size = 10): FsEntry {
  return { name, isDir, size, modTime: "2026-01-01T00:00:00Z" };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("HomeFilesDialog", () => {
  let root: Root;
  let container: HTMLDivElement;
  let requests: { readonly method: string; readonly url: URL }[];
  let listing: (url: URL) => Response;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    requests = [];
    listing = (url) => json({
      path: HOME,
      parent: null,
      entries: url.searchParams.get("reveal") === "1" ? [entry(".ssh", true), entry("notes.txt")] : [entry("notes.txt")],
    });
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), window.location.origin);
      const method = init?.method ?? "GET";
      requests.push({ method, url });
      if (url.pathname === "/api/me/home/fs/list") return listing(url);
      if (url.pathname === "/api/me/home/fs/read") return json({ content: "hello", size: 5 });
      if (url.pathname === "/api/me/home/fs/entry") return new Response(null, { status: 204 });
      if (url.pathname === "/api/me/home/fs/usage") {
        return json({ home: HOME, totalBytes: 2048, files: 2, truncated: false, largest: [{ path: `${HOME}/notes.txt`, size: 2000 }] });
      }
      return json({ error: "unexpected" }, 500);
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

  async function mount(): Promise<void> {
    await act(async () => root.render(
      <I18nContext.Provider value={i18n}>
        <HomeFilesDialog onClose={() => undefined} />
      </I18nContext.Provider>,
    ));
    await settle();
  }

  function rowNames(): (string | null)[] {
    return [...document.querySelectorAll<HTMLElement>("[role=treeitem]")].map((row) => row.textContent);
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

  it("lists the caller's home without naming a user and reveals credential files only on request", async () => {
    await mount();
    expect(rowNames()).toEqual(["notes.txt"]);
    const first = requests[0]?.url;
    expect(first?.pathname).toBe("/api/me/home/fs/list");
    expect(first?.searchParams.has("reveal")).toBe(false);
    expect([...(first?.searchParams.keys() ?? [])].some((key) => key.toLowerCase().includes("user"))).toBe(false);

    const reveal = document.querySelector<HTMLInputElement>(".th-hfiles-reveal input");
    if (reveal === null) throw new Error("Missing reveal toggle");
    await click(reveal);
    expect(rowNames()).toEqual([".ssh", "notes.txt"]);
    expect(document.querySelector(".th-hfiles-warning")).not.toBeNull();
  });

  it("shows the empty and error states", async () => {
    listing = () => json({ path: HOME, parent: null, entries: [] });
    await mount();
    expect(document.querySelector(".th-pfiles-status")?.textContent).toBe("This folder is empty");

    await act(async () => root.unmount());
    root = createRoot(container);
    listing = () => json({ error: "home files unavailable" }, 404);
    await mount();
    const status = document.querySelector(".th-pfiles-status--error");
    expect(status?.textContent).toContain("home files unavailable");
    expect(status?.querySelector("button")?.textContent).toBe("Retry");
  });

  it("deletes only after confirmation", async () => {
    await mount();
    await click(document.querySelector<HTMLElement>(`[data-th-tree-path="${HOME}/notes.txt"]`) ?? container);
    await click(button("Delete"));
    expect(document.querySelector(".th-confirm-message")?.textContent).toContain(`${HOME}/notes.txt`);
    await click(button("Cancel"));
    expect(requests.some((request) => request.method === "DELETE")).toBe(false);

    await click(button("Delete"));
    const confirm = document.querySelector<HTMLButtonElement>(".th-confirm-actions .th-btn--danger");
    if (confirm === null) throw new Error("Missing confirm");
    await click(confirm);
    const deletion = requests.find((request) => request.method === "DELETE");
    expect(deletion?.url.pathname).toBe("/api/me/home/fs/entry");
    expect(deletion?.url.searchParams.get("path")).toBe(`${HOME}/notes.txt`);
    expect(document.querySelector(".th-pfiles-feedback")?.textContent).toBe("Deleted");
    expect(document.querySelector(".th-pfiles-viewer-head")).toBeNull();
  });

  it("reports total home size and the largest files", async () => {
    await mount();
    await click(button("Disk usage"));
    expect(document.querySelector(".th-hfiles-total")?.textContent).toBe("2.0 KB in 2 files");
    expect([...document.querySelectorAll(".th-hfiles-largest li")].map((item) => item.textContent)).toEqual([`${HOME}/notes.txt2.0 KB`]);
  });
});
