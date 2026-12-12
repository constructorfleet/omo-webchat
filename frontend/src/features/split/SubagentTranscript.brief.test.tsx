import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { i18n, requireElement } from "./chatPaneTestHarness";
import { SubagentTranscript } from "./SubagentTranscript";

function entry(text: string, role = "assistant") {
  return { type: "message", id: "e1", message: { role, content: [{ type: "text", text }], timestamp: 1 } };
}

function respond(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

describe("SubagentTranscript parent brief", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(respond({
      task: { task_id: "st_b", name: "replay-diff", status: "completed", task_summary: "Diff events" },
      lineage: [],
      sessionId: "child-b",
      mode: "tail",
      entries: [entry("# Parent task\n\nKeep the complete instruction **available**.", "user"), entry("done")],
      historyComplete: true,
    })));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("opens the complete parent brief in a markdown dialog with copy", async () => {
    // Given a child transcript whose first user turn is its complete parent brief.
    await act(async () => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <SubagentTranscript wsId="ws1" chatId="chat1" chatName="Parent" taskId="st_b" focused onNavigate={() => undefined} />
        </I18nContext.Provider>,
      );
      for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    });
    // When the reader activates the header's View Brief action.
    const trigger = requireElement([...container.querySelectorAll<HTMLButtonElement>("button")]
      .find(button => button.textContent?.includes(i18n.t("subagent.viewBrief"))), "view brief trigger");
    act(() => trigger.click());
    // Then the full markdown is rendered in an accessible dialog and can be copied.
    const dialog = requireElement(document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]'), "brief dialog");
    expect(dialog.querySelector("h1")?.textContent).toBe("Parent task");
    expect(dialog.textContent).toContain("Keep the complete instruction available.");
    expect(dialog.querySelector(".th-copy-control-button")).not.toBeNull();
    expect(container.querySelector(".th-chat-msg--user")).toBeNull();
  });
});
