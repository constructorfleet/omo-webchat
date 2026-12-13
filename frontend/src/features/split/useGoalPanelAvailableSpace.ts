import { useEffect, useState } from "react";

export const TRANSCRIPT_MIN_BAND_PX = 120;

function verticalMargins(element: Element): number {
  const style = window.getComputedStyle(element);
  return (Number.parseFloat(style.marginTop) || 0) + (Number.parseFloat(style.marginBottom) || 0);
}

function outerHeight(element: Element): number {
  return element.getBoundingClientRect().height + verticalMargins(element);
}

interface GoalPanelSpaceOptions {
  readonly minSelfPx?: number;
}

export function computeGoalPanelAvailableSpace(
  column: HTMLElement,
  selfPanel?: Element | null,
  options?: GoalPanelSpaceOptions,
): number {
  let fixed = 0;
  const content = column.querySelector(":scope > .th-chat-main-content");
  const bands = [...column.children, ...(content?.children ?? [])];
  for (const child of bands) {
    if (
      child === selfPanel
      || child === content
      || child.matches(".th-chat-scrollport, .th-chat-transcript-frame, .th-goal-shelf, .th-goal-panel")
    ) continue;
    if (child.querySelector(".th-goal-shelf")) continue;
    fixed += outerHeight(child);
  }

  let auxiliary = 0;
  for (const shelf of column.querySelectorAll(".th-goal-shelf")) {
    auxiliary += verticalMargins(shelf);
    for (const band of shelf.querySelectorAll(".th-activity-bar-row")) {
      auxiliary += outerHeight(band);
    }
  }

  const selfMargins = selfPanel ? verticalMargins(selfPanel) : 0;
  const available = column.getBoundingClientRect().height - fixed - selfMargins;
  if (options?.minSelfPx === undefined) {
    return available - auxiliary - TRANSCRIPT_MIN_BAND_PX;
  }
  const reserve = Math.min(
    TRANSCRIPT_MIN_BAND_PX + auxiliary,
    Math.max(0, available - options.minSelfPx),
  );
  return available - reserve;
}

interface GoalPanelSpace {
  readonly availableSpacePx: number | null;
  readonly selfPanelHeightPx: number | null;
}

interface Registration {
  readonly shelf: HTMLElement;
  readonly panel: HTMLElement | null;
  readonly update: (value: GoalPanelSpace) => void;
}

const columns = new WeakMap<HTMLElement, ReturnType<typeof createColumnAllocator>>();

function createColumnAllocator(column: HTMLElement) {
  const registrations = new Map<HTMLElement, Registration>();
  const observed = new Set<Element>();
  let preferredHeight = Math.round(window.innerHeight * 0.4);

  const measure = (entries: readonly ResizeObserverEntry[] = []): void => {
    if (column.getBoundingClientRect().height === 0) return;
    for (const registration of registrations.values()) {
      const content = registration.panel?.querySelector(".th-goal-content");
      if (content && registration.panel) {
        const style = getComputedStyle(registration.panel);
        const natural = content.getBoundingClientRect().height;
        if (natural > 0) {
          preferredHeight = Math.max(
            48,
            natural
              + (Number.parseFloat(style.paddingTop) || 0)
              + (Number.parseFloat(style.paddingBottom) || 0)
              + (Number.parseFloat(style.borderBottomWidth) || 0),
          );
        }
      }
      const budget = Math.max(0, computeGoalPanelAvailableSpace(column));
      const capped = Math.min(
        budget,
        preferredHeight,
        Math.round(window.innerHeight * 0.4),
      );
      const availableSpacePx = capped >= 48 ? capped : 0;
      const panelEntry = entries.find((entry) => entry.target === registration.panel);
      registration.update({
        availableSpacePx,
        selfPanelHeightPx: panelEntry?.contentRect.height ?? null,
      });
    }
  };

  const resize = new ResizeObserver((entries) => measure(entries));
  const refresh = (): void => {
    const next = new Set<Element>([
      column,
      ...column.children,
      ...column.querySelectorAll(
        ".th-chat-main-content > *, .th-activity-bar-row, .th-goal-content, .th-goal-panel, .th-goal-shelf",
      ),
    ]);
    for (const item of observed) {
      if (!next.has(item)) {
        resize.unobserve(item);
        observed.delete(item);
      }
    }
    for (const item of next) {
      if (!observed.has(item)) {
        resize.observe(item);
        observed.add(item);
      }
    }
  };
  const mutation = new MutationObserver(() => {
    refresh();
    measure();
  });
  const measureViewport = (): void => measure();
  mutation.observe(column, { childList: true, subtree: true });
  window.addEventListener("resize", measureViewport);

  return {
    add(registration: Registration): void {
      registrations.set(registration.shelf, registration);
      refresh();
      measure();
    },
    remove(shelf: HTMLElement): void {
      registrations.delete(shelf);
      if (registrations.size > 0) {
        refresh();
        measure();
        return;
      }
      resize.disconnect();
      mutation.disconnect();
      window.removeEventListener("resize", measureViewport);
      columns.delete(column);
    },
  };
}

export function useGoalPanelAvailableSpace(
  active: boolean,
  shelf: HTMLElement | null,
  selfPanel: HTMLElement | null,
): GoalPanelSpace {
  const [value, setValue] = useState<GoalPanelSpace>({
    availableSpacePx: null,
    selfPanelHeightPx: null,
  });

  useEffect(() => {
    const column = shelf?.closest<HTMLElement>(".th-chat-main");
    return () => {
      if (column && shelf) columns.get(column)?.remove(shelf);
    };
  }, [active, shelf]);

  useEffect(() => {
    const column = shelf?.closest<HTMLElement>(".th-chat-main");
    if (!active || !shelf || typeof ResizeObserver === "undefined") {
      setValue({ availableSpacePx: null, selfPanelHeightPx: null });
      return;
    }
    if (!column) {
      setValue({ availableSpacePx: null, selfPanelHeightPx: null });
      const observer = new ResizeObserver((entries) => {
        const entry = entries.find((candidate) => candidate.target === selfPanel);
        if (entry) {
          setValue({
            availableSpacePx: null,
            selfPanelHeightPx: entry.contentRect.height,
          });
        }
      });
      if (selfPanel) observer.observe(selfPanel);
      return () => observer.disconnect();
    }

    let owner = columns.get(column);
    if (!owner) {
      owner = createColumnAllocator(column);
      columns.set(column, owner);
    }
    owner.add({
      shelf,
      panel: selfPanel,
      update: (next) => setValue((previous) => {
        const selfPanelHeightPx = next.selfPanelHeightPx ?? previous.selfPanelHeightPx;
        return previous.availableSpacePx === next.availableSpacePx
          && previous.selfPanelHeightPx === selfPanelHeightPx
          ? previous
          : { ...next, selfPanelHeightPx };
      }),
    });
  }, [active, shelf, selfPanel]);

  return value;
}
