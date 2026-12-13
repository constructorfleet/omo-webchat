import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeGoalPanelAvailableSpace,
  TRANSCRIPT_MIN_BAND_PX,
} from "./useGoalPanelAvailableSpace";

function mockHeight(element: Element, height: number): void {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    height,
    width: 600,
    top: 0,
    bottom: height,
    left: 0,
    right: 600,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

function measured(className: string, height: number, margin = "0"): HTMLElement {
  const element = document.createElement("div");
  element.className = className;
  element.style.marginTop = margin;
  mockHeight(element, height);
  return element;
}

describe("computeGoalPanelAvailableSpace", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("budgets fixed bands and goal chrome without reading the panel allocation", () => {
    const column = measured("th-chat-main", 800);
    const composer = measured("th-chat-input", 100, "5px");
    const status = measured("th-chat-status", 20);
    const shelf = measured("th-goal-shelf", 0, "9px");
    const bar = measured("th-activity-bar-row", 30);
    const panel = measured("th-goal-panel", 80);
    shelf.append(bar, panel);
    column.append(composer, status, shelf);
    document.body.appendChild(column);

    expect(TRANSCRIPT_MIN_BAND_PX).toBe(120);
    expect(computeGoalPanelAvailableSpace(column, panel)).toBe(516);
    mockHeight(panel, 320);
    expect(computeGoalPanelAvailableSpace(column, panel)).toBe(516);
    const banner = measured("th-send-error-banner", 45);
    column.prepend(banner);
    expect(computeGoalPanelAvailableSpace(column, panel)).toBe(471);
  });

  it("does not count the transcript overlay frame as a fixed band", () => {
    const column = measured("th-chat-main", 800);
    const content = measured("th-chat-main-content", 0);
    const frame = measured("th-chat-transcript-frame", 400);
    frame.append(measured("th-chat-scrollport", 400));
    const composer = measured("th-chat-input", 100);
    content.append(frame);
    column.append(content, composer);
    document.body.appendChild(column);

    expect(computeGoalPanelAvailableSpace(column)).toBe(
      800 - 100 - TRANSCRIPT_MIN_BAND_PX,
    );
  });

  it("counts a notice band as a fixed band above the composer", () => {
    const column = measured("th-chat-main", 800);
    const content = measured("th-chat-main-content", 0);
    const scrollport = measured("th-chat-scrollport", 400);
    content.append(scrollport);
    const controls = measured("th-chat-controls", 24);
    const dock = measured("th-question-band", 60);
    const composer = measured("th-chat-input", 100);
    column.append(content, controls, dock, composer);
    document.body.appendChild(column);

    expect(computeGoalPanelAvailableSpace(column)).toBe(496);
    mockHeight(dock, 90);
    expect(computeGoalPanelAvailableSpace(column)).toBe(466);
    dock.remove();
    expect(computeGoalPanelAvailableSpace(column)).toBe(
      800 - 24 - 100 - TRANSCRIPT_MIN_BAND_PX,
    );
  });

  it("counts the measured panel margins against its budget", () => {
    const column = measured("th-chat-main", 800);
    const composer = measured("th-chat-input", 100);
    const dock = measured("th-question-band", 60, "4px");
    dock.style.marginBottom = "2px";
    column.append(dock, composer);
    document.body.appendChild(column);

    expect(computeGoalPanelAvailableSpace(column, dock)).toBe(574);
  });

  it("yields the transcript reserve to the panel minimum when the column is tight", () => {
    const column = measured("th-chat-main", 300);
    const controls = measured("th-chat-controls", 24);
    const composer = measured("th-chat-input", 100);
    const dock = measured("th-question-band", 60);
    column.append(controls, dock, composer);
    document.body.appendChild(column);

    expect(computeGoalPanelAvailableSpace(column, dock)).toBe(56);
    expect(computeGoalPanelAvailableSpace(column, dock, { minSelfPx: 74 })).toBe(74);
    mockHeight(column, 160);
    expect(computeGoalPanelAvailableSpace(column, dock, { minSelfPx: 74 })).toBe(36);
    mockHeight(column, 800);
    expect(computeGoalPanelAvailableSpace(column, dock, { minSelfPx: 74 })).toBe(556);
  });

  it("excludes the panel under measurement from fixed bands", () => {
    const column = measured("th-chat-main", 800);
    const composer = measured("th-chat-input", 100);
    const dock = measured("th-question-band", 60);
    column.append(composer, dock);
    document.body.appendChild(column);

    expect(computeGoalPanelAvailableSpace(column, dock)).toBe(580);
    mockHeight(dock, 200);
    expect(computeGoalPanelAvailableSpace(column, dock)).toBe(580);
    mockHeight(dock, 20);
    expect(computeGoalPanelAvailableSpace(column, dock)).toBe(580);
  });

  it("subtracts the queue slot as a fixed band", () => {
    const column = measured("th-chat-main", 800);
    const composer = measured("th-chat-input", 120);
    const status = measured("th-chat-status", 24);
    const queue = measured("th-queue", 28);
    column.append(composer, status, queue);
    document.body.appendChild(column);

    expect(computeGoalPanelAvailableSpace(column)).toBe(508);
    mockHeight(queue, 200);
    expect(computeGoalPanelAvailableSpace(column)).toBe(336);
  });
});
