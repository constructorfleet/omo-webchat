import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nContext, translate, type I18nValue } from "../../i18n";
import type { TurnDisplayData } from "../../lib/turnDisplaySettings";
import { TurnDisplaySettingsEditor } from "./TurnDisplaySettingsEditor";
import type { TurnDisplaySettingsState } from "./useTurnDisplaySettings";

const i18n: I18nValue = {
  lang: "en",
  setLang: () => undefined,
  font: "system",
  setFont: () => undefined,
  fontSize: 13,
  setFontSize: () => undefined,
  t: (key, vars) => translate("en", key, vars),
};

describe("TurnDisplaySettingsEditor", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("shows the lower scope and resets a project mode to inherit", () => {
    const data: TurnDisplayData = {
      modes: { thinking: "expanded" },
      resolved: {
        thinking: { mode: "expanded", source: "project" },
        tools: { mode: "minimal", source: "user" },
        subagents: { mode: "collapsed", source: "default" },
        summaries: { mode: "collapsed", source: "default" },
        hooks: { mode: "collapsed", source: "default" },
        answers: { mode: "collapsed", source: "default" },
      },
      inheritedResolved: {
        thinking: { mode: "collapsed", source: "user" },
        tools: { mode: "minimal", source: "user" },
        subagents: { mode: "collapsed", source: "default" },
        summaries: { mode: "collapsed", source: "default" },
        hooks: { mode: "collapsed", source: "default" },
        answers: { mode: "collapsed", source: "default" },
      },
    };
    const setMode = vi.fn(async () => undefined);
    const state: TurnDisplaySettingsState = {
      data,
      loading: false,
      saving: false,
      failed: false,
      reload: () => undefined,
      setMode,
    };
    act(() => root.render(
      <I18nContext.Provider value={i18n}>
        <TurnDisplaySettingsEditor scope={{ kind: "project", wsId: "ws" }} state={state} />
      </I18nContext.Provider>,
    ));

    const thinking = container.querySelector<HTMLSelectElement>(".th-turn-display-select");
    const reset = container.querySelector<HTMLButtonElement>('[aria-label="Reset Thinking"]');
    expect(thinking?.value).toBe("expanded");
    expect(container.textContent).toContain("your settings");
    expect(container.querySelectorAll(".th-turn-display-preview")).toHaveLength(6);
    expect(container.querySelector(".th-turn-display-preview")?.textContent)
      .toContain("Thinking preview");
    if (reset === null) throw new Error("project inheritance reset is missing");
    expect(reset.disabled).toBe(false);
    expect(reset.querySelector("svg")).not.toBeNull();
    expect(reset.textContent).toBe("");

    act(() => reset.click());

    expect(setMode).toHaveBeenCalledWith("thinking", undefined);
  });
});
