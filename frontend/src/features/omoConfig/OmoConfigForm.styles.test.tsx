import { readFileSync } from "node:fs";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import { OmoConfigForm } from "./OmoConfigForm";

/**
 * Issue #115: the RJSF Form mode must speak the application's visual language
 * - sections as cards on the raised surface, labelled fields with a required
 * marker, array entries as their own cards, and ghost action buttons that use
 * the shared .th-btn primitives instead of raw Bootstrap classes.
 */

const SCHEMA = {
  type: "object",
  properties: {
    providers: {
      type: "object",
      title: "Providers",
      properties: {
        api_key: { type: "string", title: "API key" },
        models: { type: "array", title: "Models", items: { type: "string" } },
      },
      required: ["api_key"],
    },
  },
};

const VALUE = { providers: { api_key: "sk-test", models: ["a"] } };

let root: Root;
let container: HTMLDivElement;

function Harness(): React.ReactElement {
  const config = useAppConfig();
  const [value, setValue] = useState<Record<string, unknown>>(VALUE);
  return (
    <I18nContext.Provider value={config}>
      <OmoConfigForm value={value} schema={SCHEMA} onChange={setValue} />
    </I18nContext.Provider>
  );
}

async function mount(): Promise<void> {
  await act(async () => root.render(<Harness />));
  await act(async () => {
    for (let pass = 0; pass < 4; pass += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("OmoConfigForm visual language", () => {
  it("renders object sections as titled cards", async () => {
    await mount();
    const sections = [...document.querySelectorAll(".th-omo-config-section")];
    expect(sections).toHaveLength(1);
    const title = sections[0]?.querySelector(".th-omo-config-section-title");
    expect(title?.textContent).toBe("Providers");
    expect(sections[0]?.querySelector(".th-omo-config-section-body")).not.toBeNull();
  });

  it("marks required fields and labels every control", async () => {
    await mount();
    const required = [...document.querySelectorAll(".th-omo-config-required")];
    expect(required.length).toBeGreaterThanOrEqual(1);
    const labels = [...document.querySelectorAll<HTMLLabelElement>("label.th-omo-config-label")];
    expect(labels.length).toBeGreaterThanOrEqual(1);
    for (const label of labels) {
      expect(label.htmlFor, `label ${label.textContent} names a control`).not.toBe("");
      expect(document.getElementById(label.htmlFor), `label ${label.textContent} targets a control`).not.toBeNull();
    }
  });

  it("renders array entries as cards with icon-only actions", async () => {
    await mount();
    const items = [...document.querySelectorAll(".th-omo-config-array-item")];
    expect(items).toHaveLength(1);
    expect(items[0]?.querySelector(".th-omo-config-array-index")?.textContent).toBe("1");
    const add = document.querySelector<HTMLButtonElement>(".th-omo-config-add");
    const remove = document.querySelector<HTMLButtonElement>(".th-omo-config-remove");
    expect(add?.className).toContain("th-btn-icon");
    expect(remove?.className).toContain("th-btn-icon");
    expect(remove?.className).toContain("th-btn-icon--danger");
    for (const button of [add, remove]) {
      expect(button?.textContent?.trim()).toBe("");
      expect(button?.querySelector("svg")).not.toBeNull();
      expect((button?.getAttribute("aria-label") ?? "").length).toBeGreaterThan(0);
      expect(button?.getAttribute("title") ?? "").not.toBe("");
    }
  });

  it("uses no word-carrying buttons anywhere in the form", async () => {
    await mount();
    const wordy = [...document.querySelectorAll<HTMLButtonElement>(".th-omo-config-rjsf button")]
      .filter((button) => (button.textContent ?? "").trim() !== "")
      .map((button) => (button.textContent ?? "").trim());
    expect(wordy).toEqual([]);
  });

  it("styles sections, fields, array cards, and focus in omo-config.css", () => {
    const css = readFileSync("src/styles/omo-config.css", "utf8");
    const rule = (selector: string): string => {
      for (const match of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const selectors = (match[1] ?? "").split(",").map((part) => part.trim());
        if (selectors.includes(selector)) return match[2] ?? "";
      }
      return "";
    };
    const section = rule(".th-omo-config-section");
    expect(section).toContain("background: var(--th-surface-raised)");
    expect(section).toContain("border: 1px solid var(--th-border)");
    expect(section).toContain("border-radius: var(--th-radius)");
    expect(rule(".th-omo-config-array-item")).toContain("border-radius: var(--th-radius-sm)");
    expect(rule(".th-omo-config-rjsf input.form-control:focus")).toContain("box-shadow: 0 0 0 3px var(--th-ring)");
  });
});
