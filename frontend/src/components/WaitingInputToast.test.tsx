import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext } from "../i18n";
import type { I18nValue } from "../i18n";
import { WaitingInputToast } from "./WaitingInputToast";
import type { LiveSessionSummary } from "../features/workspace/useLiveSessionSummaries";

const i18n: I18nValue = {
  lang: "en",
  setLang: () => undefined,
  font: "system",
  setFont: () => undefined,
  fontSize: 13,
  setFontSize: () => undefined,
  t: (key, vars) => (vars ? `${key} ${Object.values(vars).join(" ")}` : key),
};

function summary(id: string, title: string): LiveSessionSummary {
  return {
    id,
    title,
    waitingForInput: true,
    runningCount: 0,
    doneCount: 0,
    dagDone: 0,
    dagTotal: 0,
    dagRunning: 0,
    lastLine: null,
    taskSideOversized: false,
    dagSideOversized: false,
  };
}

class FakeNotification {
  static permission: NotificationPermission = "granted";
  static requestPermission = vi.fn(async (): Promise<NotificationPermission> => "granted");
  static instances: FakeNotification[] = [];
  readonly title: string;
  readonly options: NotificationOptions;
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(title: string, options?: NotificationOptions) {
    this.title = title;
    this.options = options ?? {};
    FakeNotification.instances.push(this);
  }
}

describe("WaitingInputToast", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    FakeNotification.permission = "granted";
    FakeNotification.requestPermission.mockClear();
    FakeNotification.instances = [];
    vi.stubGlobal("Notification", FakeNotification);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function render(
    waiting: readonly LiveSessionSummary[],
    viewing: readonly string[],
    onAnswer = vi.fn(),
  ): typeof onAnswer {
    act(() => {
      root.render(
        <I18nContext.Provider value={i18n}>
          <WaitingInputToast waiting={waiting} viewing={new Set(viewing)} onAnswer={onAnswer} />
        </I18nContext.Provider>,
      );
    });
    return onAnswer;
  }

  it("shows an orange waiting toast and navigates to the waiting session on Answer", () => {
    const onAnswer = render([summary("s-1", "Refactor auth")], ["other"]);

    const toast = container.querySelector(".th-toast--waiting");
    expect(toast).not.toBeNull();
    expect(toast!.textContent).toContain("toast.waitingForInput");
    expect(toast!.textContent).toContain("Refactor auth");
    act(() => {
      toast!.querySelector<HTMLButtonElement>(".th-toast-action")!.click();
    });
    expect(onAnswer).toHaveBeenCalledWith("s-1");
  });

  it("stays hidden while the user is looking at the waiting session", () => {
    render([summary("s-1", "Refactor auth")], ["s-1"]);

    expect(container.querySelector(".th-toast--waiting")).toBeNull();
  });

  it("raises a browser notification for a background tab with granted permission", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      const onAnswer = render([summary("s-1", "Refactor auth")], []);

      const toast = container.querySelector(".th-toast--waiting");
      expect(toast).not.toBeNull();
      expect(FakeNotification.instances).toHaveLength(1);
      expect(FakeNotification.instances[0]!.title).toBe("toast.waitingForInputTitle");
      expect(FakeNotification.instances[0]!.options.tag).toBe("th-waiting-s-1");
      act(() => FakeNotification.instances[0]!.onclick?.());
      expect(onAnswer).toHaveBeenCalledWith("s-1");
      expect(FakeNotification.instances[0]!.close).toHaveBeenCalled();
    } finally {
      visibility.mockRestore();
    }
  });

  it("does not notify without permission and offers an enable action for default permission", () => {
    FakeNotification.permission = "default";
    render([summary("s-1", "Refactor auth")], []);

    expect(FakeNotification.instances).toHaveLength(0);
    const enable = container.querySelector<HTMLButtonElement>(".th-toast-notify-enable");
    expect(enable).not.toBeNull();
    act(() => enable!.click());
    expect(FakeNotification.requestPermission).toHaveBeenCalledOnce();
  });

  it("renders the toast without crashing when the browser has no Notification API", () => {
    vi.stubGlobal("Notification", undefined);
    render([summary("s-1", "Refactor auth")], []);

    expect(container.querySelector(".th-toast--waiting")).not.toBeNull();
    expect(container.querySelector(".th-toast-notify-enable")).toBeNull();
  });
});
