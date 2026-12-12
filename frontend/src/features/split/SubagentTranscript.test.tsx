import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { i18n, requireElement } from "./chatPaneTestHarness";
import { SubagentTranscript } from "./SubagentTranscript";
import { SUBAGENT_POLL_MS } from "./useSubagentTranscript";

function entry(id: string, text: string, role = "assistant") {
  return { type: "message", id, message: { role, content: [{ type: "text", text }], timestamp: 1 } };
}

function page(overrides: Record<string, unknown> = {}) {
  return {
    task: {
      task_id: "st_b", name: "replay-diff", status: "running", task_summary: "Diff the replayed events",
      category: "deep", model: "anthropic/claude", started_at: new Date(Date.now() - 65_000).toISOString(),
    },
    lineage: [{ task_id: "st_a", name: "patch", task_summary: "Patch the webhook" }],
    sessionId: "child-b",
    mode: "tail",
    entries: [entry("e1", "Task prompt from patch", "user"), entry("e2", "first finding")],
    historyComplete: true,
    ...overrides,
  };
}

function respond(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("SubagentTranscript", () => {
  let container: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;
  let navigations: (string | null)[];

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    navigations = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function settle(): Promise<void> {
    await act(async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
    });
  }

  async function render(): Promise<void> {
    act(() => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <SubagentTranscript wsId="ws1" chatId="chat1" chatName="Deflake payment webhook" taskId="st_b"
            focused onNavigate={taskId => navigations.push(taskId)} />
        </I18nContext.Provider>,
      );
    });
    await settle();
  }

  async function advancePoll(): Promise<void> {
    await act(async () => {
      vi.advanceTimersByTime(SUBAGENT_POLL_MS);
    });
    await settle();
  }

  it("shows breadcrumbs, task facts and the transcript, then appends live deltas", async () => {
    fetchMock.mockResolvedValueOnce(respond(page()));
    await render();

    expect(fetchMock.mock.calls[0]?.[0]).toBe("/api/workspaces/ws1/chats/chat1/tasks/st_b/transcript");
    const crumbs = requireElement(container.querySelector("nav.th-subagent-crumbs"), "breadcrumbs");
    expect([...crumbs.querySelectorAll("li")].map(item => item.textContent)).toEqual([
      "Deflake payment webhook", "Patch the webhook", "Diff the replayed events" + i18n.t("activity.status.running"),
    ]);
    const meta = requireElement(container.querySelector(".th-subagent-meta"), "meta").textContent ?? "";
    expect(meta).toContain("deep");
    expect(meta).toContain("anthropic/claude");
    expect(meta).toContain("1m");
    expect(container.textContent).toContain("first finding");
    expect(container.querySelector(".th-chat-input")).toBeNull();

    fetchMock.mockResolvedValueOnce(respond(page({ mode: "delta", entries: [entry("e3", "second finding")] })));
    await advancePoll();
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/workspaces/ws1/chats/chat1/tasks/st_b/transcript?first=e1&last=e2&complete=1");
    expect(container.textContent).toContain("first finding");
    expect(container.textContent).toContain("second finding");

    const buttons = [...crumbs.querySelectorAll("button")];
    act(() => buttons[1]?.click());
    act(() => buttons[0]?.click());
    expect(navigations).toEqual(["st_a", null]);
    expect(container.querySelector(".th-subagent-close, .th-subagent-parent")).toBeNull();
    expect(container.querySelectorAll(".th-activity-chip")).toHaveLength(1);
    expect(meta).toContain("1m");
  });

  it("stops polling once a finished task's read brings nothing new", async () => {
    fetchMock.mockResolvedValueOnce(respond(page({ task: { task_id: "st_b", name: "replay-diff", status: "completed" } })));
    await render();
    expect(container.querySelector(".th-subagent-live")).toBeNull();
    await advancePoll();
    await advancePoll();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("opens the complete parent brief in an accessible markdown dialog with copy", async () => {
    // Given the first user turn contains the parent's full markdown instruction.
    fetchMock.mockResolvedValueOnce(respond(page({ entries: [entry("e1", "# Parent task\n\nKeep the full brief **available**.", "user")] })));
    await render();
    expect(container.querySelector("[data-agent-meta]")).not.toBeNull();
    const trigger = requireElement([...container.querySelectorAll<HTMLButtonElement>("button")]
      .find(button => button.textContent?.includes("subagent.viewBrief")), "view brief trigger");
    expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");
    expect(container.querySelector("[data-task-brief]")).toBeNull();
    // When the reader opens the parent brief.
    act(() => trigger.click());
    // Then the entire markdown is rendered and the original brief can be copied.
    const dialog = requireElement(document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]'), "brief dialog");
    expect(dialog.querySelector("h1")?.textContent).toBe("Parent task");
    expect(dialog.textContent).toContain("Keep the full brief available.");
    expect(dialog.querySelector(".th-copy-control-button")).not.toBeNull();
    expect(container.querySelector(".th-chat-msg--user")).toBeNull();
  });

  it("reports a transcript the server will not serve", async () => {
    fetchMock.mockResolvedValueOnce(respond({ error: "not found" }, 404));
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(i18n.t("subagent.unavailable"));
    await advancePoll();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
