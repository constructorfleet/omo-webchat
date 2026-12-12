import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { FileBrowser } from "./FileBrowser";
import { fsDelete, fsList, fsRead, fsWrite, uploadFiles } from "./terminal";
import { i18n } from "./fileBrowserTestSupport";

vi.mock("./terminal", () => ({
  fsList: vi.fn(),
  fsRead: vi.fn(),
  fsWrite: vi.fn(),
  fsDelete: vi.fn(),
  uploadFiles: vi.fn(),
  downloadUrl: (path: string) => `/api/fs/download?path=${encodeURIComponent(path)}`,
}));

const listing = (entries: { name: string; isDir: boolean; size?: number; modTime?: string }[]) => ({
  path: "/work",
  parent: null,
  entries: entries.map((entry) => ({
    name: entry.name,
    isDir: entry.isDir,
    size: entry.size ?? (entry.isDir ? 0 : 12),
    modTime: entry.modTime ?? "2026-01-01T00:00:00Z",
  })),
});

describe("FileBrowser folder and file actions", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.clearAllMocks();
    vi.mocked(fsList).mockResolvedValue(listing([
      { name: "assets", isDir: true },
      { name: "notes.txt", isDir: false },
    ]));
    vi.mocked(fsRead).mockResolvedValue({ content: "", size: 0 });
    vi.mocked(fsWrite).mockResolvedValue(undefined);
    vi.mocked(fsDelete).mockResolvedValue(undefined);
    vi.mocked(uploadFiles).mockResolvedValue(undefined);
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

  const render = (): Promise<void> =>
    act(async () => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <FileBrowser
            path="/work"
            wsId="workspace-1"
            tmId="terminal-1"
            onClose={() => undefined}
            notify={() => undefined}
            width={320}
            onWidthChange={() => undefined}
          />
        </I18nContext.Provider>,
      );
    });

  it("creates a file from the folder action and reopens it as an editor", async () => {
    await render();

    const newFile = container.querySelector<HTMLButtonElement>('[aria-label*="New file in"]');
    if (!newFile) throw new Error("Folder new-file action is missing");
    await act(async () => {
      newFile.click();
    });

    const nameInput = container.querySelector<HTMLInputElement>(".th-editor-name-input");
    if (!nameInput) throw new Error("Draft name input is missing");
    expect(fsRead).not.toHaveBeenCalled();

    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setValue?.call(nameInput, "upload.svg");
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const editor = container.querySelector<HTMLTextAreaElement>(".th-editor-area");
    if (!editor) throw new Error("Editor textarea is missing");
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setValue?.call(editor, "<svg/>");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>(".th-editor-save")?.click();
    });

    expect(fsWrite).toHaveBeenCalledExactlyOnceWith(
      "/work/assets/upload.svg",
      "<svg/>",
      { wsId: "workspace-1" },
    );
    expect(container.querySelector<HTMLInputElement>(".th-editor-name-input")).toBeNull();
    expect(container.querySelector(".th-editor-name")?.textContent).toContain("upload.svg");
  });

  it("deletes a file after confirmation and refreshes the listing", async () => {
    await render();
    vi.mocked(fsList).mockClear();

    const remove = container.querySelector<HTMLButtonElement>('[aria-label*="Delete"]');
    if (!remove) throw new Error("File delete action is missing");
    await act(async () => {
      remove.click();
    });

    const confirmButton = [...document.querySelectorAll<HTMLButtonElement>(".th-confirm-actions .th-btn")]
      .find((button) => button.textContent?.trim() === "Delete");
    if (!confirmButton) throw new Error("Delete confirmation is missing");
    await act(async () => {
      confirmButton.click();
    });

    expect(fsDelete).toHaveBeenCalledExactlyOnceWith("/work/notes.txt", "workspace-1", undefined);
    expect(fsList).toHaveBeenCalled();
  });

  it("keeps the file when the delete confirmation is canceled", async () => {
    await render();

    const remove = container.querySelector<HTMLButtonElement>('[aria-label*="Delete"]');
    if (!remove) throw new Error("File delete action is missing");
    await act(async () => {
      remove.click();
    });

    const cancel = [...document.querySelectorAll<HTMLButtonElement>(".th-confirm-actions .th-btn")]
      .find((button) => button.textContent?.trim() === "Cancel");
    if (!cancel) throw new Error("Cancel confirmation is missing");
    await act(async () => {
      cancel.click();
    });

    expect(fsDelete).not.toHaveBeenCalled();
    expect(container.querySelector('[aria-label*="Delete"]')).not.toBeNull();
  });

  it("uploads picked files into the folder that requested them", async () => {
    await render();

    const upload = container.querySelector<HTMLButtonElement>('[aria-label*="Upload to"]');
    if (!upload) throw new Error("Folder upload action is missing");
    const picker = [...container.querySelectorAll<HTMLInputElement>('input[type="file"]')];
    const folderPicker = picker[picker.length - 1];
    if (!folderPicker || folderPicker.getAttribute("aria-hidden") !== "true") {
      throw new Error("Folder picker is missing");
    }

    const file = new File(["x"], "tiny.txt", { type: "text/plain" });
    Object.defineProperty(folderPicker, "files", { configurable: true, value: [file] });
    await act(async () => {
      upload.click();
    });
    await act(async () => {
      folderPicker.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(uploadFiles).toHaveBeenCalledExactlyOnceWith("workspace-1", "terminal-1", [file], "/work/assets");
  });

  it("expands the panel full-screen and restores it", async () => {
    await render();

    const expand = container.querySelector<HTMLButtonElement>('[aria-label="Expand files panel"]');
    if (!expand) throw new Error("Expand action is missing");
    expect(container.querySelector(".th-files--expanded")).toBeNull();

    await act(async () => {
      expand.click();
    });
    expect(container.querySelector(".th-files--expanded")).not.toBeNull();
    expect(container.querySelector('[aria-label="Restore files panel"]')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[aria-label="Restore files panel"]')?.click();
    });
    expect(container.querySelector(".th-files--expanded")).toBeNull();
  });
});
