import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activityState,
  makeTask,
  mountRunSidebar,
  renderSidebar,
  unmountRunSidebar,
  type RunSidebarHarness,
} from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";

describe("RunSidebar run summary issue #211", () => {
  let harness: RunSidebarHarness;

  beforeEach(() => {
    harness = mountRunSidebar();
  });

  afterEach(async () => {
    await unmountRunSidebar(harness);
  });

  it("renders the task heading, todo subheading, and provider/model/category metadata in order", () => {
    renderSidebar(harness, activityState({
      tasks: [makeTask({ name: "Explore", taskSummary: "Find the cause of the header gap", model: "claude-sonnet-4" })],
      todo: [{ name: "Subagent work", tasks: [{ content: "Trace panel layout", status: "in_progress" }] }],
    }), { provider: "anthropic", model: "claude-sonnet-4" });

    const summary = requireElement(harness.container.querySelector('[data-run-summary="primary"]'), "primary summary");
    const taskHeading = requireElement(summary.querySelector("h3"), "task heading");
    const todoSubheading = requireElement(summary.querySelector("h4"), "todo subheading");
    const metadata = requireElement(summary.querySelector("[data-run-summary-meta]"), "summary metadata");

    expect(taskHeading.textContent).toBe("Find the cause of the header gap");
    expect(todoSubheading.textContent).toBe("Trace panel layout");
    expect(metadata.textContent).toBe("anthropic · claude-sonnet-4 | Explore");
    expect(taskHeading.compareDocumentPosition(todoSubheading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(todoSubheading.compareDocumentPosition(metadata) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
