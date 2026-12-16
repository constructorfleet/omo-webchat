import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToastKind } from "../../components/SessionTree";
import { I18nContext } from "../../i18n";
import { ApiError } from "../../lib/api";
import { i18n } from "../terminal/fileBrowserTestSupport";
import type { FsEntry, FsFile, FsList, FsLocation } from "../terminal/terminal";
import type { Workspace } from "../workspace/workspace";
import { ProjectFilesDialog } from "./ProjectFilesDialog";
import type { ProjectFileEditorProps } from "./ProjectFileEditor";

// allow: SIZE_OK — The shared filesystem fixture keeps dialog behavior tests on one real component setup.
const fsMock = vi.hoisted(() => ({
  fsList: vi.fn<(path: string, wsId?: string) => Promise<FsList>>(),
  fsRead: vi.fn<(path: string, wsId?: string) => Promise<FsFile>>(),
  fsWrite: vi.fn<(path: string, content: string, location?: FsLocation) => Promise<void>>(),
  editor: null as ProjectFileEditorProps | null,
}));

vi.mock("../terminal/terminal", () => ({
  fsList: fsMock.fsList,
  fsRead: fsMock.fsRead,
  fsWrite: fsMock.fsWrite,
  downloadUrl: (path: string, wsId?: string) => `/dl/${wsId ?? ""}${path}`,
}));

// jsdom cannot run Monaco; a textarea stands in.
vi.mock("./ProjectFileEditor", () => ({
  ProjectFileEditor: (props: ProjectFileEditorProps) => {
    fsMock.editor = props;
    return (
      <textarea
        className="th-test-editor"
        value={props.value}
        readOnly={props.readOnly}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      />
    );
  },
}));

function entry(name: string, isDir = false, size = 10): FsEntry {
  return { name, isDir, size, modTime: "2026-01-01T00:00:00Z" };
}

const TREE: Readonly<Record<string, readonly FsEntry[]>> = {
  "/p": [entry("main.ts"), entry("src", true), entry("logo.svg"), entry("clip.mp4"), entry("blob.dat"), entry("notes.md"), entry("index.html")],
  "/p/src": [entry("app.go"), entry("deep", true)],
  "/p/src/deep": [],
};

const FILES: Readonly<Record<string, string>> = {
  "/p/main.ts": "export const a = 1;\n",
  "/p/notes.md": "# notes\n",
  "/p/index.html": "<h1>Preview</h1><script>alert(1)</script>",
  "/p/src/app.go": "package main\n",
};

const WORKSPACE: Workspace = { id: "ws-1", name: "Demo", path: "/p", chats: [] };

describe("ProjectFilesDialog", () => {
  let root: Root;
  let container: HTMLDivElement;
  let onClose: ReturnType<typeof vi.fn<() => void>>;
  let notify: ReturnType<typeof vi.fn<(msg: string, kind?: ToastKind) => void>>;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    fsMock.editor = null;
    fsMock.fsList.mockReset().mockImplementation(async (path) => {
      const entries = TREE[path];
      if (entries === undefined) throw new ApiError(404, "path not found");
      return { path, parent: null, entries };
    });
    fsMock.fsRead.mockReset().mockImplementation(async (path) => {
      const content = FILES[path];
      if (content === undefined) throw new ApiError(415, "binary file cannot be edited");
      return { content, size: content.length };
    });
    fsMock.fsWrite.mockReset().mockResolvedValue(undefined);
    onClose = vi.fn<() => void>();
    notify = vi.fn<(msg: string, kind?: ToastKind) => void>();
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

  async function mount(readOnly = false): Promise<void> {
    await act(async () => root.render(
      <I18nContext.Provider value={i18n}>
        <ProjectFilesDialog workspace={WORKSPACE} readOnly={readOnly} terminal="none" onClose={onClose} notify={notify} />
      </I18nContext.Provider>,
    ));
    await settle();
  }

  function rows(): HTMLElement[] {
    return [...document.querySelectorAll<HTMLElement>("[role=treeitem]")];
  }

  function row(path: string): HTMLElement {
    const found = rows().find((candidate) => candidate.dataset["thTreePath"] === path);
    if (found === undefined) throw new Error(`Missing row ${path}`);
    return found;
  }

  function button(label: string): HTMLButtonElement | undefined {
    return [...document.querySelectorAll<HTMLButtonElement>("#th-pfiles-dialog button")]
      .find((candidate) => candidate.textContent === label);
  }

  async function click(element: HTMLElement): Promise<void> {
    await act(async () => element.click());
    await settle();
  }

  async function key(target: HTMLElement, init: KeyboardEventInit): Promise<void> {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    });
    await settle();
  }

  function type(value: string): void {
    const editor = document.querySelector<HTMLTextAreaElement>(".th-test-editor");
    if (editor === null) throw new Error("Missing editor");
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    act(() => {
      setter?.call(editor, value);
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("lists folders first with file-type icons and lazy-loads a folder once", async () => {
    await mount();
    expect(rows().map((item) => item.textContent)).toEqual(["src", "blob.dat", "clip.mp4", "index.html", "logo.svg", "main.ts", "notes.md"]);
    expect(row("/p/logo.svg").querySelector("[data-th-file-icon]")?.getAttribute("data-th-file-icon")).toBe("image");
    expect(row("/p/main.ts").querySelector("[data-th-file-icon]")?.getAttribute("data-th-file-icon")).toBe("code");
    expect(fsMock.fsList).toHaveBeenCalledTimes(1);

    await click(row("/p/src"));
    expect(row("/p/src").getAttribute("aria-expanded")).toBe("true");
    expect(row("/p/src/app.go").getAttribute("aria-level")).toBe("2");
    await click(row("/p/src"));
    expect(rows().some((item) => item.dataset["thTreePath"] === "/p/src/app.go")).toBe(false);
    await click(row("/p/src"));
    expect(row("/p/src/app.go")).toBeDefined();
    expect(fsMock.fsList).toHaveBeenCalledTimes(2);
  });

  it("navigates the tree with the keyboard", async () => {
    await mount();
    const first = row("/p/src");
    expect(first.tabIndex).toBe(0);
    act(() => first.focus());
    await key(first, { key: "ArrowRight" });
    expect(row("/p/src").getAttribute("aria-expanded")).toBe("true");
    await key(row("/p/src"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(row("/p/src/deep"));
    await key(row("/p/src/deep"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(row("/p/src/app.go"));
    await key(row("/p/src/app.go"), { key: "Enter" });
    expect(fsMock.fsRead).toHaveBeenCalledWith("/p/src/app.go", "ws-1");
    expect(fsMock.editor?.language).toBe("go");
    await key(row("/p/src/app.go"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(row("/p/src"));
    await key(row("/p/src"), { key: "End" });
    expect(document.activeElement).toBe(row("/p/notes.md"));
  });

  it("edits a text file in Monaco and saves with Ctrl+S", async () => {
    await mount();
    await click(row("/p/main.ts"));
    expect(fsMock.editor?.language).toBe("typescript");
    expect(fsMock.editor?.value).toBe("export const a = 1;\n");
    expect(button("Save")?.disabled).toBe(true);
    expect(document.querySelector(".th-pfiles-editor")?.hasAttribute("data-th-own-keys")).toBe(true);

    type("export const a = 2;\n");
    expect(document.querySelector(".th-pfiles-dirty")).not.toBeNull();
    expect(button("Save")?.disabled).toBe(false);
    expect(button("Save")?.querySelector("svg")).not.toBeNull();

    const editor = document.querySelector<HTMLTextAreaElement>(".th-test-editor");
    if (editor === null) throw new Error("Missing editor");
    await key(editor, { key: "s", ctrlKey: true });
    expect(fsMock.fsWrite).toHaveBeenCalledWith("/p/main.ts", "export const a = 2;\n", { wsId: "ws-1" });
    expect(notify).toHaveBeenCalledWith("Saved", "success");
    expect(document.querySelector(".th-pfiles-dirty")).toBeNull();
    expect(button("Save")?.disabled).toBe(true);
  });

  it("disables editing and saving when read-only", async () => {
    await mount(true);
    expect(document.querySelector(".th-pfiles-badge")?.textContent).toBe("Read only");
    await click(row("/p/notes.md"));
    expect(fsMock.editor?.readOnly).toBe(true);
    expect(fsMock.editor?.language).toBe("markdown");
    expect(button("Save")).toBeUndefined();
    const editor = document.querySelector<HTMLTextAreaElement>(".th-test-editor");
    if (editor === null) throw new Error("Missing editor");
    await key(editor, { key: "s", metaKey: true });
    expect(fsMock.fsWrite).not.toHaveBeenCalled();
  });

  it("previews Markdown and HTML without executing project HTML scripts", async () => {
    await mount();
    await click(row("/p/notes.md"));
    const preview = button("Preview");
    if (preview === undefined) throw new Error("Missing preview action");
    await click(preview);
    expect(document.querySelector(".th-pfiles-markdown h1")?.textContent).toBe("notes");
    const edit = button("Edit");
    if (edit === undefined) throw new Error("Missing edit action");
    await click(edit);
    await click(row("/p/index.html"));
    const htmlPreview = button("Preview");
    if (htmlPreview === undefined) throw new Error("Missing preview action");
    await click(htmlPreview);
    const frame = document.querySelector<HTMLIFrameElement>(".th-pfiles-html-preview");
    expect(frame?.getAttribute("sandbox")).toBe("");
    expect(frame?.getAttribute("srcdoc")).toContain("<script>");
  });

  it("renders SVG through an img from the raw endpoint, never inline", async () => {
    await mount();
    await click(row("/p/logo.svg"));
    const image = document.querySelector<HTMLImageElement>(".th-pfiles-media img");
    expect(image?.getAttribute("src")).toBe("/api/workspaces/ws-1/fs/raw?path=%2Fp%2Flogo.svg");
    expect(document.querySelector(".th-pfiles-viewer svg:not([data-th-file-icon]) script")).toBeNull();
    expect(fsMock.fsRead).not.toHaveBeenCalled();
  });

  it("plays video with controls", async () => {
    await mount();
    await click(row("/p/clip.mp4"));
    const video = document.querySelector<HTMLVideoElement>(".th-pfiles-media video");
    expect(video?.hasAttribute("controls")).toBe(true);
    expect(video?.getAttribute("src")).toBe("/api/workspaces/ws-1/fs/raw?path=%2Fp%2Fclip.mp4");
  });

  it("offers a download for a binary file the text read rejects", async () => {
    await mount();
    await click(row("/p/blob.dat"));
    expect(document.querySelector(".th-pfiles-notice")?.textContent).toContain("binary file");
    expect(document.querySelectorAll(".th-pfiles-viewer button").length).toBeGreaterThan(0);
    const download = document.querySelector<HTMLButtonElement>(".th-pfiles-download");
    expect(download?.getAttribute("aria-label")).toBe("Download");
    expect(download?.querySelector("svg")).not.toBeNull();
    expect(fsMock.editor).toBeNull();
  });

  it("confirms before discarding unsaved edits on switch and close", async () => {
    await mount();
    await click(row("/p/main.ts"));
    type("changed");

    await click(row("/p/notes.md"));
    const cancel = [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === "Cancel");
    expect(cancel).toBeDefined();
    if (cancel !== undefined) await click(cancel);
    expect(fsMock.editor?.value).toBe("changed");

    const close = document.querySelector<HTMLButtonElement>("#th-pfiles-dialog .th-modal-close");
    if (close === null) throw new Error("Missing close");
    await click(close);
    expect(onClose).not.toHaveBeenCalled();
    const discard = [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === "Discard");
    if (discard === undefined) throw new Error("Missing discard");
    await click(discard);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
