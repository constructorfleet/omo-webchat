import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext, translate } from "../../i18n";
import type { I18nValue } from "../../i18n";
import { FileEditor } from "./FileEditor";
import { fsRead, fsWrite } from "./terminal";

vi.mock("./terminal", () => ({ fsRead: vi.fn(), fsWrite: vi.fn() }));

const i18n: I18nValue = {
  lang: "en",
  setLang: () => undefined,
  font: "system",
  setFont: () => undefined,
  fontSize: 13,
  setFontSize: () => undefined,
  t: (key, vars) => translate("en", key, vars),
};

describe("FileEditor preview and drafts", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.clearAllMocks();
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

  it("switches between edit and preview through a segmented control", async () => {
    vi.mocked(fsRead).mockResolvedValue({ content: "line one\nline two", size: 15 });
    await act(async () => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <FileEditor
            path="/work/notes.txt"
            name="notes.txt"
            onClose={() => undefined}
            notify={() => undefined}
          />
        </I18nContext.Provider>,
      );
    });

    const radios = [...container.querySelectorAll<HTMLButtonElement>(".th-editor-seg-option")];
    expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(container.querySelector(".th-editor-preview")).toBeNull();

    await act(async () => {
      radios[1]?.click();
    });

    const preview = container.querySelector<HTMLElement>(".th-editor-preview");
    expect(preview?.textContent).toBe("line one\nline two");
    expect(container.querySelector(".th-editor-save")).toBeNull();

    await act(async () => {
      radios[0]?.click();
    });
    expect(container.querySelector<HTMLTextAreaElement>(".th-editor-area")).not.toBeNull();
  });

  it("saves through an icon-only floppy button", async () => {
    vi.mocked(fsRead).mockResolvedValue({ content: "original", size: 8 });
    vi.mocked(fsWrite).mockResolvedValue(undefined);
    await act(async () => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <FileEditor
            path="/work/file.txt"
            name="file.txt"
            onClose={() => undefined}
            notify={() => undefined}
          />
        </I18nContext.Provider>,
      );
    });

    const save = container.querySelector<HTMLButtonElement>(".th-editor-save");
    if (!save) throw new Error("Save button is missing");
    expect(save.textContent?.trim()).toBe("");
    expect(save.getAttribute("aria-label")).toBe("Save");
    expect(save.querySelector("svg")).not.toBeNull();

    const editor = container.querySelector<HTMLTextAreaElement>(".th-editor-area");
    if (!editor) throw new Error("Editor textarea is missing");
    act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setValue?.call(editor, "changed");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      save.click();
    });

    expect(fsWrite).toHaveBeenCalledExactlyOnceWith("/work/file.txt", "changed", {});
  });

  it("creates a draft file under the requested directory", async () => {
    vi.mocked(fsRead).mockResolvedValue({ content: "unused", size: 6 });
    vi.mocked(fsWrite).mockResolvedValue(undefined);
    const onSaved = vi.fn();
    await act(async () => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <FileEditor
            path="/work/assets"
            name=""
            draft={{ dir: "/work/assets" }}
            onSaved={onSaved}
            onClose={() => undefined}
            notify={() => undefined}
          />
        </I18nContext.Provider>,
      );
    });

    expect(fsRead).not.toHaveBeenCalled();
    const nameInput = container.querySelector<HTMLInputElement>(".th-editor-name-input");
    if (!nameInput) throw new Error("Draft name input is missing");

    await act(async () => {
      container.querySelector<HTMLButtonElement>(".th-editor-save")?.click();
    });
    expect(fsWrite).not.toHaveBeenCalled();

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

    expect(fsWrite).toHaveBeenCalledExactlyOnceWith("/work/assets/upload.svg", "<svg/>", {});
    expect(onSaved).toHaveBeenCalledWith("upload.svg", "/work/assets/upload.svg");
  });
});
