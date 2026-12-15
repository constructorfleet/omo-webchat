import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { activityState, makeTask, mountRunSidebar, renderSidebar, unmountRunSidebar } from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";

describe("issue #88 run panel presentation", () => {
  it("leads with useful task text, shows model and subagent todos, and closes itself", async () => {
    const harness = mountRunSidebar();
    try {
      renderSidebar(harness, activityState({
        tasks: [makeTask({ name: "Explore", taskSummary: "Find the cause of the header gap", model: "claude-sonnet-4" })],
        todo: [{ name: "Subagent work", tasks: [{ content: "Trace panel layout", status: "in_progress" }] }],
      }));
      const panel = requireElement(harness.container.querySelector("[data-run-sidebar]"), "run panel");
      expect(panel.querySelector(".th-run-summary-task")?.textContent).toContain("Find the cause of the header gap");
      expect(panel.querySelector(".th-run-summary-category")?.textContent).toContain("Explore");
      expect(panel.querySelector(".th-run-summary-model")?.textContent).toContain("claude-sonnet-4");
      expect(panel.querySelector("[data-run-tabpanel]")?.textContent).toContain("Trace panel layout");
      // The header hides its Run action while the panel is open (#147), so
      // the panel's own close button is the pointer path back out.
      expect(panel.querySelector("[data-run-close]")).not.toBeNull();
    } finally {
      await unmountRunSidebar(harness);
    }
  });

  it("keeps the parent Run toggle reachable above the narrow panel overlay", () => {
    const css = readFileSync("src/styles/run-sidebar.css", "utf8");
    const mobile = css.match(/@container chat-pane \(max-width: 494px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(mobile).toMatch(/\.th-run\s*\{[\s\S]*?top:\s*var\(--th-topbar-h\)/);
  });
});
