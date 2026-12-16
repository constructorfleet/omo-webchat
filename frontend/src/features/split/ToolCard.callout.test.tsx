import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ToolCard, type ToolCardProps } from "./ToolCard";
import { requireElement } from "./chatPaneTestHarness";

const bash: ToolCardProps = {
  toolCallId: "call-1",
  toolName: "bash",
  phase: "update",
  text: "line 1",
  isError: false,
  args: { command: "make verify --jobs 4" },
  startedAtMs: 1_000,
};

describe("ToolCard call-out dialog", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  function render(props: ToolCardProps): void {
    act(() => root.render(<ToolCard {...props} />));
  }

  function openDialog(): HTMLElement {
    const button = requireElement(container.querySelector<HTMLButtonElement>("[data-tool-callout]"), "call-out");
    act(() => button.click());
    return requireElement(document.body.querySelector<HTMLElement>("[data-run-detail]"), "detail dialog");
  }

  it("shows the full command, kind, status and run time of the call", () => {
    render({ ...bash, phase: "end", endedAtMs: 66_000, text: "ok" });
    const dialog = openDialog();
    const title = dialog.querySelector("h2")?.textContent;
    expect(title).toContain("call-1");
    expect(title).toContain("bash");
    expect(title).toContain("tool.done");
    expect(title).toContain("1m 05s");
    expect(title).not.toContain("make verify");
    expect(dialog.querySelector("[data-run-detail-invocation]")?.textContent).toBe("make verify --jobs 4");
    expect(dialog.querySelector("[data-run-detail-kind]")?.textContent).toBe("bash");
    expect(dialog.querySelector("[data-run-detail-status]")?.getAttribute("data-run-detail-status")).toBe("ok");
    expect(dialog.querySelector("[data-run-detail-duration]")?.textContent).toBe("1m 05s");
    expect(dialog.querySelector("[data-run-detail-error]")).toBeNull();
  });

  it("puts a failed call's error in an error banner", () => {
    render({ ...bash, phase: "end", isError: true, endedAtMs: 2_000, text: "compiling\nerror: missing target" });
    const dialog = openDialog();
    expect(dialog.querySelector("[data-run-detail-status]")?.getAttribute("data-run-detail-status")).toBe("error");
    const banner = dialog.querySelector("[data-run-detail-error]");
    expect(banner?.getAttribute("role")).toBe("alert");
    expect(banner?.textContent).toContain("error: missing target");
  });

  it("keeps the output current while the dialog is open", () => {
    render(bash);
    const dialog = openDialog();
    expect(dialog.querySelector("[data-run-detail-output]")?.textContent).toBe("line 1");
    render({ ...bash, text: "line 1\nline 2" });
    expect(document.body.querySelector("[data-run-detail-output]")?.textContent).toBe("line 1\nline 2");
  });

  it("names the tool and its arguments when the call has no command", () => {
    render({ ...bash, toolName: "grep", args: { pattern: "TODO", path: "src" } });
    const dialog = openDialog();
    expect(dialog.querySelector("[data-run-detail-invocation]")?.textContent)
      .toBe(`grep ${JSON.stringify({ pattern: "TODO", path: "src" }, null, 2)}`);
  });
});
