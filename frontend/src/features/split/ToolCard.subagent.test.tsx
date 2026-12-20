import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { parseEntries } from "./chatEntries";
import { i18n } from "./chatPaneTestHarness";
import { makeTask } from "./RunSidebar.support";
import { SubagentNavigationContext, SubagentTasksContext, subagentTaskIds } from "./subagentNavigation";
import { ToolCard, type ToolCardProps } from "./ToolCard";

const launch: ToolCardProps = {
  toolCallId: "call-1",
  toolName: "task",
  phase: "end",
  text: "launched",
  isError: false,
  details: { task_id: "st_1", status: "running", task_summary: "Inspect frontend" },
};

describe("subagent task ids", () => {
  it("reads a single launch and a batch launch, and ignores anything else", () => {
    expect(subagentTaskIds({ task_id: "st_1" })).toEqual(["st_1"]);
    expect(subagentTaskIds({ task_id: "st_b", items: [{ task_id: "st_x" }] })).toEqual(["st_b"]);
    expect(subagentTaskIds({ items: [{ task_id: "st_2" }, { task_id: "st_3" }, { task_id: "st_2" }, { name: "x" }] })).toEqual(["st_2", "st_3"]);
    expect(subagentTaskIds({ task_id: "../etc" })).toEqual([]);
    expect(subagentTaskIds("st_1")).toEqual([]);
  });

  it("folds a restored task result's details onto its call block", () => {
    const [message] = parseEntries([
      { type: "message", id: "a", message: { role: "assistant", content: [{ type: "toolCall", id: "call-1", name: "task", arguments: {} }] } },
      { type: "message", id: "r", message: { role: "toolResult", toolCallId: "call-1", toolName: "task", content: [{ type: "text", text: "ok" }], details: { task_id: "st_9" } } },
    ]);
    expect(subagentTaskIds(message?.blocks?.[0]?.details)).toEqual(["st_9"]);
  });
});

describe("ToolCard subagent links", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  function render(props: ToolCardProps, open: ((taskId: string) => void) | null): void {
    act(() => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <SubagentNavigationContext.Provider value={open}>
            <ToolCard {...props} />
          </SubagentNavigationContext.Provider>
        </I18nContext.Provider>,
      );
    });
  }

  it("keeps the task summary, status header, and body actions aligned inside the card", () => {
    render(launch, taskId => taskId);
    const card = container.querySelector<HTMLElement>(".th-subagent-card");
    const head = card?.querySelector<HTMLElement>(".th-subagent-card-head");
    const summary = card?.querySelector<HTMLElement>(".th-subagent-card-summary");
    const metadata = card?.querySelector<HTMLElement>(".th-subagent-card-meta");
    const actions = card?.querySelector<HTMLElement>(".th-tool-subagent-links");
    expect(head?.parentElement).toBe(card);
    expect(summary?.parentElement).toBe(card);
    expect(metadata?.parentElement).toBe(card);
    expect(actions?.parentElement).toBe(metadata);
    expect(card?.querySelectorAll(":scope > .th-subagent-card-summary")).toHaveLength(1);
    expect(metadata?.querySelectorAll(":scope > .th-tool-subagent-links")).toHaveLength(1);
  });

  it("shows the running task's model on the card and nothing when it is unknown", () => {
    const withTask = (model: string | undefined) => act(() => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <SubagentTasksContext.Provider value={new Map([["st_1", makeTask({ taskId: "st_1", ...(model === undefined ? {} : { model }) })]])}>
            <ToolCard {...launch} />
          </SubagentTasksContext.Provider>
        </I18nContext.Provider>,
      );
    });
    withTask("anthropic/claude-opus-4");
    expect(container.querySelector(".th-subagent-card [data-subagent-model]")?.textContent).toBe("anthropic/claude-opus-4");
    withTask(undefined);
    expect(container.querySelector("[data-subagent-model]")).toBeNull();
  });

  it("keeps transcript navigation on the provider and model row", () => {
    act(() => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <SubagentNavigationContext.Provider value={() => undefined}>
            <SubagentTasksContext.Provider value={new Map([["st_1", makeTask({
              taskId: "st_1",
              model: "anthropic/claude-opus-4",
            })]])}>
              <ToolCard {...launch} />
            </SubagentTasksContext.Provider>
          </SubagentNavigationContext.Provider>
        </I18nContext.Provider>,
      );
    });

    const metadata = container.querySelector(".th-subagent-card-meta");
    expect(metadata?.querySelector("[data-subagent-model]")?.textContent).toBe("anthropic/claude-opus-4");
    expect(metadata?.querySelector('[data-subagent-open="st_1"]')).not.toBeNull();
  });

  it("opens the launched subagent's transcript from its card", () => {
    const opened: string[] = [];
    render(launch, taskId => opened.push(taskId));
    const button = container.querySelector<HTMLButtonElement>('[data-subagent-open="st_1"]');
    expect(button?.getAttribute("title")).toBe(i18n.t("subagent.open"));
    expect(button?.querySelector("svg")).not.toBeNull();
    act(() => button?.click());
    expect(opened).toEqual(["st_1"]);
  });

  it("keeps transcript navigation available when the card is minimal", () => {
    const opened: string[] = [];
    render({ ...launch, displayMode: "minimal" }, taskId => opened.push(taskId));
    expect(container.querySelector("[aria-expanded]")).toBeNull();
    const button = container.querySelector<HTMLButtonElement>('[data-subagent-open="st_1"]');
    expect(button?.getAttribute("title")).toBe(i18n.t("subagent.open"));
    expect(button?.querySelector("svg")).not.toBeNull();
    act(() => button?.click());
    expect(opened).toEqual(["st_1"]);
  });

  it("finds a restored card's task id in its persisted result details", () => {
    const opened: string[] = [];
    const { details: _live, ...restored } = launch;
    render({ ...restored, resultDetails: { task_id: "st_7" } }, taskId => opened.push(taskId));
    act(() => container.querySelector<HTMLButtonElement>('[data-subagent-open="st_7"]')?.click());
    expect(opened).toEqual(["st_7"]);
  });

  it("offers no link outside a chat pane or for other tools", () => {
    render(launch, null);
    expect(container.querySelector("[data-subagent-open]")).toBeNull();
    render({ ...launch, toolName: "bash" }, () => undefined);
    expect(container.querySelector("[data-subagent-open]")).toBeNull();
  });
});
