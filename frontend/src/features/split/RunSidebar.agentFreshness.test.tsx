import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../../i18n";
import type { LifeLatchedActivityState } from "./activityState";
import {
  activityState,
  iso,
  makeDag,
  makeTask,
  mountRunSidebar,
  renderSidebar,
  unmountRunSidebar,
  type RunSidebarHarness,
} from "./RunSidebar.support";
import { i18n, requireElement } from "./chatPaneTestHarness";
import type { ActivityTask } from "./activityTypes";

describe("RunSidebar agent freshness", () => {
  let harness: RunSidebarHarness;

  beforeEach(() => {
    harness = mountRunSidebar();
  });

  afterEach(async () => {
    await unmountRunSidebar(harness);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("renders quiet agents without any alarm class, only a muted last-update note", () => {
    const tasks = (): readonly ActivityTask[] => [
      makeTask({ taskId: "fresh" }),
      makeTask({ taskId: "stale", updatedAt: iso(45_000) }),
    ];
    renderSidebar(harness, activityState({ tasks: tasks() }));

    expect(harness.container.querySelectorAll(".th-activity-stale, .th-activity-severed").length).toBe(0);
    expect(harness.container.querySelectorAll(".th-activity-quiet-note").length).toBe(0);

    renderSidebar(harness, { ...activityState({ tasks: tasks() }), runInFlight: true });
    expect(harness.container.querySelectorAll(".th-activity-stale, .th-activity-severed").length).toBe(0);
    const quietRows = harness.container.querySelectorAll(".th-activity-quiet-note");
    expect(quietRows.length).toBe(2);
    expect(quietRows[0]?.textContent).toContain("activity.lastUpdateAgo");
  });

  it("shows a 120s-quiet agent without life this run as quiet, never severed", () => {
    renderSidebar(harness, {
      ...activityState({ tasks: [makeTask({ taskId: "gone-quiet", updatedAt: iso(120_000) })] }),
      runInFlight: true,
    });

    expect(harness.container.querySelectorAll(".th-activity-severed").length).toBe(0);
    expect(harness.container.querySelectorAll(".th-activity-stale").length).toBe(0);
    const row = requireElement(harness.container.querySelector(".th-activity-agent"), "agent row");
    expect(row.textContent).toContain("activity.lastUpdateAgo");
    expect(row.textContent).not.toContain("activity.severed");
  });

  it("keeps a latched quiet agent without dag membership quiet, never severed", () => {
    const state: LifeLatchedActivityState = {
      ...activityState({ tasks: [makeTask({ taskId: "gone-quiet", updatedAt: iso(120_000) })] }),
      runInFlight: true,
      lifeSeenThisRun: new Set(["gone-quiet"]),
    };
    renderSidebar(harness, state);

    expect(harness.container.querySelectorAll(".th-activity-severed").length).toBe(0);
    const quietRows = harness.container.querySelectorAll(".th-activity-quiet-note");
    expect(quietRows.length).toBe(1);
    expect(quietRows[0]?.textContent).toContain("activity.lastUpdateAgo");
  });

  it("severs a latched quiet agent whose own dag run is stale too", () => {
    const state: LifeLatchedActivityState = {
      ...activityState({
        tasks: [makeTask({ taskId: "gone-quiet", updatedAt: iso(120_000) })],
        dags: [makeDag({
          nodes: [{ id: "c", prompt: "gamma step", dependsOn: [], state: "running", taskId: "gone-quiet" }],
          lastActivityAt: iso(120_000),
        })],
      }),
      runInFlight: true,
      lifeSeenThisRun: new Set(["gone-quiet"]),
    };
    renderSidebar(harness, state);

    const severedRows = harness.container.querySelectorAll(".th-activity-severed");
    expect(severedRows.length).toBe(1);
    expect(severedRows[0]?.textContent).toContain("activity.severed");
  });

  it("keeps a member agent quiet while its own dag run is still fresh", () => {
    const state: LifeLatchedActivityState = {
      ...activityState({
        tasks: [makeTask({ taskId: "gone-quiet", updatedAt: iso(120_000) })],
        dags: [makeDag({
          nodes: [{ id: "c", prompt: "gamma step", dependsOn: [], state: "running", taskId: "gone-quiet" }],
          lastActivityAt: iso(5_000),
        })],
      }),
      runInFlight: true,
      lifeSeenThisRun: new Set(["gone-quiet"]),
    };
    renderSidebar(harness, state);

    expect(harness.container.querySelectorAll(".th-activity-severed").length).toBe(0);
    expect(harness.container.querySelectorAll(".th-activity-quiet-note").length).toBe(1);
  });

  it("renders the quiet note localized for the active locale", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(iso(0)));
    const localized = (lang: "ko" | "en"): void => {
      vi.spyOn(i18n, "t").mockImplementation((key, vars) => translate(lang, key, vars));
      renderSidebar(harness, {
        ...activityState({ tasks: [makeTask({ taskId: "quiet", updatedAt: iso(45_000) })] }),
        runInFlight: true,
      });
      const note = requireElement(
        harness.container.querySelector(".th-activity-quiet-note"),
        "quiet note",
      );
      expect(note.textContent).toBe(lang === "ko" ? "마지막 업데이트 45s 전" : "last update 45s ago");
    };

    localized("ko");
    localized("en");
  });
});
