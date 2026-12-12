import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { FileTree, fileIconOf } from "./FileTree";
import { i18n } from "./fileBrowserTestSupport";

describe("FileTree rows and icons", () => {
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

  it("maps extensions to file-type icons", () => {
    expect(fileIconOf("main.go").name).toBe("IconFileCode");
    expect(fileIconOf("app.tsx").name).toBe("IconFileCode");
    expect(fileIconOf("logo.png").name).toBe("IconFileImage");
    expect(fileIconOf("bundle.zip").name).toBe("IconFileArchive");
    expect(fileIconOf("readme.md").name).toBe("IconFileCode");
    expect(fileIconOf("notes.txt").name).toBe("IconFileText");
    expect(fileIconOf("Makefile").name).toBe("IconFileText");
  });

  it("offers upload and new-file actions on folders and delete on files", async () => {
    const onNewFile = vi.fn();
    const onUploadTo = vi.fn();
    const onDeleteFile = vi.fn();
    await act(async () => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <FileTree
            entries={[
              { name: "assets", isDir: true, size: 0, modTime: "2026-01-01T00:00:00Z" },
              { name: "notes.txt", isDir: false, size: 5, modTime: "2026-01-01T00:00:00Z" },
            ]}
            path="/work"
            locale="en"
            onOpenFile={() => undefined}
            onNewFile={onNewFile}
            onUploadTo={onUploadTo}
            onDeleteFile={onDeleteFile}
          />
        </I18nContext.Provider>,
      );
    });

    const rows = [...container.querySelectorAll<HTMLElement>(".th-files-row")];
    const folderRow = rows.find((row) => row.querySelector(".th-files-name--dir")?.textContent === "assets");
    const fileRow = rows.find((row) => row.querySelector(".th-files-name--link")?.textContent === "notes.txt");
    if (!folderRow || !fileRow) throw new Error("rows missing");

    const upload = folderRow.querySelector<HTMLButtonElement>('[aria-label*="Upload to"]');
    const newFile = folderRow.querySelector<HTMLButtonElement>('[aria-label*="New file in"]');
    if (!upload || !newFile) throw new Error("folder actions missing");
    act(() => upload.click());
    act(() => newFile.click());
    expect(onUploadTo).toHaveBeenCalledWith("/work/assets");
    expect(onNewFile).toHaveBeenCalledWith("/work/assets");

    const remove = fileRow.querySelector<HTMLButtonElement>('[aria-label*="Delete"]');
    if (!remove) throw new Error("delete action missing");
    act(() => remove.click());
    expect(onDeleteFile).toHaveBeenCalledWith("notes.txt", "/work");
  });

  it("hides write actions in read-only mode", async () => {
    await act(async () => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <FileTree
            entries={[
              { name: "assets", isDir: true, size: 0, modTime: "2026-01-01T00:00:00Z" },
              { name: "notes.txt", isDir: false, size: 5, modTime: "2026-01-01T00:00:00Z" },
            ]}
            path="/work"
            locale="en"
            readOnly
            onOpenFile={() => undefined}
            onNewFile={() => undefined}
            onUploadTo={() => undefined}
            onDeleteFile={() => undefined}
          />
        </I18nContext.Provider>,
      );
    });

    expect(container.querySelector('[aria-label*="Upload to"]')).toBeNull();
    expect(container.querySelector('[aria-label*="New file in"]')).toBeNull();
    expect(container.querySelector('[aria-label*="Delete"]')).toBeNull();
    expect(container.querySelector(".th-files-dl")).not.toBeNull();
  });
});
