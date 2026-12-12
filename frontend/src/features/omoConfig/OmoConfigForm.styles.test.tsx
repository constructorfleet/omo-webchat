import { readFileSync } from "node:fs";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import { OmoConfigForm } from "./OmoConfigForm";

/**
 * Issue #115: the Form mode follows the omo-ui reference theme - collapsible
 * section cards with divided rows, label/control field rows, a switch for
 * booleans, a segmented control for short enums, a stepper for integers, and
 * icon-only actions with accessible names.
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
        enabled: { type: "boolean", title: "Enabled" },
        retries: { type: "integer", title: "Retries" },
        mode: { type: "string", title: "Mode", enum: ["fast", "deep"] },
      },
      required: ["api_key"],
    },
  },
};

const VALUE = { providers: { api_key: "sk-test", models: ["a"], enabled: true, retries: 2, mode: "fast" } };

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

describe("OmoConfigForm reference theme", () => {
  it("renders collapsible section cards with divided rows", async () => {
    await mount();
    const sections = [...document.querySelectorAll(".th-omo-config-section")];
    expect(sections.length).toBeGreaterThanOrEqual(2);
    const section = sections.find((candidate) => candidate.querySelector(".th-omo-config-section-title")?.textContent === "Providers");
    expect(section).toBeDefined();
    expect(section?.querySelector(".th-omo-config-section-title")?.textContent).toBe("Providers");
    const toggle = section?.querySelector<HTMLButtonElement>(".th-omo-config-section-toggle");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    const bodyId = toggle?.getAttribute("aria-controls") ?? "";
    expect(document.getElementById(bodyId)?.querySelector(".th-omo-config-card")).not.toBeNull();
    expect(section?.querySelectorAll(".th-omo-config-row").length).toBeGreaterThanOrEqual(4);
  });

  it("renders label and control as a row and marks required fields", async () => {
    await mount();
    const fields = [...document.querySelectorAll(".th-omo-config-field")];
    expect(fields.length).toBeGreaterThanOrEqual(5);
    const labelled = fields.filter((field) => field.querySelector("label.th-omo-config-label-text") !== null);
    expect(labelled.length).toBeGreaterThanOrEqual(3);
    const required = document.querySelectorAll(".th-omo-config-required");
    expect(required.length).toBeGreaterThanOrEqual(1);
    const apiKeyField = labelled.find((field) => (field.querySelector("label")?.textContent ?? "").includes("API key"));
    expect(apiKeyField?.querySelector(".th-omo-config-required")).not.toBeNull();
    expect(apiKeyField?.querySelector(".th-omo-config-control input")).not.toBeNull();
  });

  it("uses a switch for booleans, a segmented control for short enums, and a stepper for integers", async () => {
    await mount();
    expect(document.querySelector('[role="switch"]')).not.toBeNull();
    const segmented = document.querySelector('[role="radiogroup"]');
    expect(segmented?.querySelectorAll('[role="radio"]').length).toBe(2);
    expect(segmented?.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toBe("fast");
    const stepper = document.querySelector(".th-omo-config-stepper");
    expect(stepper?.querySelectorAll("button").length).toBe(2);
    expect(stepper?.querySelector<HTMLInputElement>(".th-omo-config-stepper-value")?.value).toBe("2");
  });

  it("keeps array entries in the card with icon-only actions and an add button", async () => {
    await mount();
    const items = [...document.querySelectorAll(".th-omo-config-array-item")];
    expect(items).toHaveLength(1);
    expect(items[0]?.querySelector(".th-omo-config-array-index")?.textContent).toBe("1");
    const tools = items[0]?.querySelector('.th-omo-config-array-item-tools[role="group"]');
    expect(tools?.getAttribute("aria-label")).toContain("1");
    const remove = items[0]?.querySelector<HTMLButtonElement>(".th-omo-config-remove");
    expect(remove?.textContent?.trim()).toBe("");
    expect(remove?.querySelector("svg")).not.toBeNull();
    expect((remove?.getAttribute("aria-label") ?? "").length).toBeGreaterThan(0);
    const add = document.querySelector<HTMLButtonElement>(".th-omo-config-card-foot button");
    expect(add?.textContent).toContain("Add item");
  });

  it("uses no word-carrying icon buttons anywhere in the form", async () => {
    await mount();
    const wordy = [...document.querySelectorAll<HTMLButtonElement>(".th-omo-config-rjsf button.th-btn-icon")]
      .filter((button) => (button.textContent ?? "").trim() !== "")
      .map((button) => (button.textContent ?? "").trim());
    expect(wordy).toEqual([]);
  });

  it("styles rows, cards, and controls in omo-config.css", () => {
    const css = readFileSync("src/styles/omo-config.css", "utf8");
    const rule = (selector: string): string => {
      for (const match of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const selectors = (match[1] ?? "").split(",").map((part) => part.trim());
        if (selectors.includes(selector)) return match[2] ?? "";
      }
      return "";
    };
    expect(rule(".th-omo-config-card")).toContain("background: var(--th-surface-raised)");
    expect(rule(".th-omo-config-card")).toContain("border-radius: var(--th-radius)");
    expect(rule(".th-omo-config-field")).toContain("display: flex");
    expect(rule(".th-omo-config-label")).toContain("flex: 1");
    expect(rule(".th-omo-config-control")).toContain("max-width: 55%");
    expect(rule(".th-omo-config-array-item-tools")).toContain("display: flex");
    expect(css).toContain("appearance: none");
    expect(css).toContain("transform: rotate(90deg)");
    expect(css).toContain("border: 1px solid var(--th-border)");
    expect(css).toContain("background: var(--th-surface-raised)");
    expect(css).toContain("@media (max-width: 640px)");
  });
});
