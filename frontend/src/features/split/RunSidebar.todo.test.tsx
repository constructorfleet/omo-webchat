import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { click } from "./RunSidebar.support";
import type { TodoPhase } from "./activityTypes";
import {
  activityState,
  mountRunSidebar,
  renderSidebar,
  unmountRunSidebar,
  type RunSidebarHarness,
} from "./RunSidebar.support";
import { requireElement } from "./chatPaneTestHarness";

const activityShelfCss = readFileSync("src/styles/activity-shelf.css", "utf8");

describe("RunSidebar", () => {
  let harness: RunSidebarHarness;

  beforeEach(() => {
    harness = mountRunSidebar();
  });

  afterEach(async () => {
    await unmountRunSidebar(harness);
  });

  it("renders todo phases as timeline rows with a status glyph per task", () => {
    const todo: readonly TodoPhase[] = [
      {
        name: "Phase 1",
        tasks: [
          { content: "completed item", status: "completed" as const },
          { content: "active item", status: "in_progress" as const },
          { content: "dropped item", status: "abandoned" as const },
          { content: "later item", status: "pending" as const },
        ],
      },
    ];
    renderSidebar(harness, activityState({ todo }));

    const items = harness.container.querySelectorAll(".th-activity-todo-task");
    expect(items.length).toBe(4);
    const glyphOf = (index: number): string | null => {
      const glyph = items[index]?.querySelector(".th-activity-lane > .th-activity-glyph");
      const kind = [...(glyph?.classList ?? [])].find(
        (name) => name.startsWith("th-activity-glyph--") && name !== "th-activity-glyph--live",
      );
      return kind?.slice("th-activity-glyph--".length) ?? null;
    };
    expect(glyphOf(0)).toBe("done");
    expect(glyphOf(1)).toBe("running");
    expect(glyphOf(2)).toBe("stopped");
    expect(glyphOf(3)).toBe("pending");
    // The glyph is decorative; the localized status word rides in the chip.
    expect(items[1]?.querySelector(".th-activity-lane")?.getAttribute("aria-hidden")).toBe("true");
    const chipOf = (index: number): string | null =>
      [...(items[index]?.querySelector(".th-activity-chip")?.classList ?? [])].find(
        (name) => name.startsWith("th-activity-chip--"),
      ) ?? null;
    expect(items[1]?.querySelector(".th-activity-chip")?.textContent).toBe("activity.todoStatus.in_progress");
    expect(chipOf(0)).toBe("th-activity-chip--ok");
    expect(chipOf(1)).toBe("th-activity-chip--running");
    expect(chipOf(2)).toBe("th-activity-chip--muted");
    expect(chipOf(3)).toBe("th-activity-chip--muted");
    expect(items[0]?.className).toContain("th-activity-todo-task--completed");
    expect(items[1]?.className).toContain("th-activity-todo-task--in_progress");

    // Honest motion: the in-progress arc spins only while a run is in flight.
    expect(harness.container.querySelector(".th-activity-glyph--live")).toBeNull();
    renderSidebar(harness, { ...activityState({ todo }), runInFlight: true });
    const live = harness.container.querySelectorAll(".th-activity-glyph--live");
    expect(live.length).toBe(1);
    expect(live[0]?.closest(".th-activity-todo-task")?.className).toContain("th-activity-todo-task--in_progress");
  });

  it("keeps the active todo spinner moving at run cadence and static under reduced motion", () => {
    expect(activityShelfCss).toMatch(/\.th-activity-glyph--live\s*\{[^}]*animation:\s*th-activity-glyph-spin var\(--th-dur-run\) linear infinite;/);
    expect(activityShelfCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.th-activity-glyph--live,[\s\S]*?animation:\s*none;/);
  });

  it("collapses todo phases and filters completed tasks without losing the phase", () => {
    const todo: readonly TodoPhase[] = [
      { name: "Phase 1", tasks: [
        { content: "completed item", status: "completed" },
        { content: "active item", status: "in_progress" },
      ] },
    ];
    renderSidebar(harness, activityState({ todo }));

    const phase = requireElement(
      harness.container.querySelector<HTMLDetailsElement>("[data-todo-phase]"),
      "todo phase disclosure",
    );
    expect(phase.open).toBe(true);
    expect(harness.container.querySelectorAll(".th-activity-todo-task").length).toBe(2);

    const filter = requireElement(
      harness.container.querySelector<HTMLButtonElement>("[data-todo-completed-toggle]"),
      "completed todo filter",
    );
    click(filter);
    expect(filter.getAttribute("aria-pressed")).toBe("true");
    expect(harness.container.querySelectorAll(".th-activity-todo-task").length).toBe(1);
    expect(harness.container.querySelector(".th-activity-todo-text")?.textContent).toBe("active item");
    click(filter);
    expect(filter.getAttribute("aria-pressed")).toBe("false");
    expect(harness.container.querySelectorAll(".th-activity-todo-task").length).toBe(2);

    const summary = requireElement(phase.querySelector("summary"), "todo phase summary");
    click(summary);
    expect(phase.open).toBe(false);
  });
});
