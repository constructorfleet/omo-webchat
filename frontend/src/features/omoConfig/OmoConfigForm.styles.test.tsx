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
  title: "Oh My OpenCode Configuration",
  description: "root wrapper",
  properties: {
    model_profile: { type: "string", title: "Model profile" },
    session_wake: {
      type: "object",
      title: "Session wake",
      properties: { limit: { type: "integer", title: "Limit" } },
    },
    providers: {
      type: "object",
      title: "Providers",
      properties: {
        api_key: { type: "string", title: "API key" },
        models: { type: "array", title: "Models", items: { type: "string" } },
        enabled: { type: "boolean", title: "Enabled" },
        footer: { type: ["boolean", "string"], title: "Footer", default: false },
        retries: { type: "integer", title: "Retries" },
        mode: { type: "string", title: "Mode", enum: ["fast", "deep"] },
        limits: {
          type: "object",
          title: "Limits",
          properties: { max_tokens: { type: "integer", title: "Max tokens" } },
        },
        aliases: {
          type: "object",
          title: "Aliases",
          additionalProperties: {
            type: "object",
            properties: { command: { type: "string" } },
          },
        },
        hooks: {
          type: "array",
          title: "Hooks",
          items: {
            type: "object",
            properties: { command: { type: "string" } },
          },
        },
        retry: {
          title: "Retry",
          anyOf: [
            { type: "integer" },
            { type: "string", const: "unlimited" },
          ],
        },
        text_verbosity: { type: "string" },
        temperature: { type: "number", multipleOf: 0.5 },
        children: { type: "integer" },
      },
      required: ["api_key"],
    },
  },
};

const VALUE = {
  session_wake: { limit: 3 },
  providers: {
    api_key: "sk-test",
    models: ["a"],
    enabled: true,
    retries: 2,
    mode: "fast",
    limits: { max_tokens: 100 },
    aliases: { web: { command: "serve" } },
    hooks: [{ command: "boot" }],
  },
  retry: 3,
  text_verbosity: "high",
  temperature: 1.5,
  children: 2,
};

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
    const section = sections.find((candidate) => candidate.querySelector(".th-omo-config-section-title")?.textContent === "Session wake");
    expect(section).toBeDefined();
    expect(section?.querySelector(".th-omo-config-section-title")?.textContent).toBe("Session wake");
    const toggle = section?.querySelector<HTMLButtonElement>(".th-omo-config-section-toggle");
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    const bodyId = toggle?.getAttribute("aria-controls") ?? "";
    expect(document.getElementById(bodyId)?.querySelector(".th-omo-config-card")).not.toBeNull();
    expect(section?.querySelectorAll(".th-omo-config-row").length).toBeGreaterThanOrEqual(1);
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
    expect(stepper?.querySelector<HTMLInputElement>(".th-omo-config-stepper-value")?.value).toBe("3");
  });

  it("keeps array entries in the card with icon-only actions and an add button", async () => {
    await mount();
    const items = [...document.querySelectorAll(".th-omo-config-array-item")];
    expect(items).toHaveLength(2);
    expect(items[0]?.querySelector(".th-omo-config-array-index")?.textContent).toBe("1");
    const tools = items[0]?.querySelector('.th-omo-config-array-item-tools[role="group"]');
    expect(tools?.getAttribute("aria-label")).toContain("1");
    const remove = items[0]?.querySelector<HTMLButtonElement>(".th-omo-config-remove");
    expect(remove?.textContent?.trim()).toBe("");
    expect(remove?.querySelector("svg")).not.toBeNull();
    expect((remove?.getAttribute("aria-label") ?? "").length).toBeGreaterThan(0);
    const add = document.querySelector<HTMLButtonElement>(".th-omo-config-section-bar .th-omo-config-add");
    expect(add?.querySelector("svg")).not.toBeNull();
    expect(add?.getAttribute("aria-label")).toContain("Add item");
    expect(document.querySelector(".th-omo-config-card-foot")).toBeNull();
  });

  it("keeps scalar array item actions in line with the row and object item actions in the section header", async () => {
    await mount();
    const scalarRow = [...document.querySelectorAll(".th-omo-config-field--bare")].find(
      (field) => field.querySelector(".th-omo-config-array-item-tools") !== null,
    );
    expect(scalarRow?.querySelector("input.th-input")).not.toBeNull();
    const hookSections = [...document.querySelectorAll(".th-omo-config-section")].filter(
      (section) => section.querySelector(".th-omo-config-section-tools") !== null,
    );
    expect(hookSections.length).toBeGreaterThanOrEqual(1);
    const tools = hookSections[0]?.querySelector(".th-omo-config-section-tools .th-omo-config-array-item-tools");
    expect(tools?.getAttribute("role")).toBe("group");
    expect(hookSections[0]?.querySelector(".th-omo-config-array-index")?.textContent).toBe("1");
  });

  it("does not render the root schema title or description as a field", async () => {
    await mount();
    expect(document.body.textContent).not.toContain("Oh My OpenCode Configuration");
    expect(document.body.textContent).not.toContain("root wrapper");
    expect(document.querySelector(".th-omo-config-rootfield")).not.toBeNull();
  });

  it("edits additional-property object names in the section header instead of a separate key box", async () => {
    await mount();
    const titleInput = document.querySelector<HTMLInputElement>("input.th-omo-config-title-input");
    expect(titleInput).not.toBeNull();
    expect(titleInput?.value).toBe("web");
    expect((titleInput?.getAttribute("aria-label") ?? "").length).toBeGreaterThan(0);
    const header = titleInput?.closest(".th-omo-config-section-bar");
    expect(header?.querySelector(".th-omo-config-section-tools .th-omo-config-remove")).not.toBeNull();
    expect(titleInput?.closest(".th-omo-config-kv")).toBeNull();
  });

  it("shows the number input inline with the toggle and renders nothing extra for Unlimited", async () => {
    await mount();
    const unionRow = [...document.querySelectorAll<HTMLElement>('.th-omo-config-seg')].pop()?.closest('.th-omo-config-field');
    if (!(unionRow instanceof HTMLElement)) throw new Error('Union row is missing');
    const stepperBefore = unionRow.querySelector('.th-omo-config-stepper');
    if (stepperBefore === null) throw new Error('Number option should render the stepper');
    const union = stepperBefore.closest('.th-omo-config-union');
    expect(union).not.toBeNull();
    expect(union?.querySelector('.th-omo-config-seg')).not.toBeNull();
    expect(union?.querySelector('.th-omo-config-stepper')).not.toBeNull();

    const unlimited = [...unionRow.querySelectorAll<HTMLButtonElement>('.th-omo-config-seg-option')]
      .find((option) => option.textContent?.trim() === 'Unlimited');
    if (unlimited === undefined) throw new Error('Unlimited option is missing');
    await act(async () => {
      unlimited.click();
    });
    expect(unionRow.querySelector('.th-omo-config-stepper')).toBeNull();
    expect(unionRow.querySelector('.th-omo-config-const-value')).toBeNull();
    expect(unionRow.querySelector('input[type=number]')).toBeNull();

    const numberOption = [...unionRow.querySelectorAll<HTMLButtonElement>('.th-omo-config-seg-option')]
      .find((option) => option.textContent?.trim() === 'Number');
    if (numberOption === undefined) throw new Error('Number option is missing');
    await act(async () => {
      numberOption.click();
    });
    expect(unionRow.querySelector('.th-omo-config-stepper')).not.toBeNull();
    expect(unionRow.querySelector('.th-omo-config-const-value')).toBeNull();
  });

  it("derives labels for union branches instead of Option N", async () => {
    await mount();
    const options = [...document.querySelectorAll(".th-omo-config-seg-option, .th-omo-config-select option")]
      .map((option) => option.textContent?.trim())
      .filter((label) => label !== "");
    expect(options).toContain("Number");
    expect(options).toContain("Unlimited");
    expect(options).not.toContain("Option 1");
    expect(options).not.toContain("Option 2");
  });

  it("title-cases property names that have no schema title", async () => {
    await mount();
    const labels = [...document.querySelectorAll(".th-omo-config-label-text")].map(
      (label) => label.textContent ?? "",
    );
    expect(labels).toContain("Text verbosity");
    expect(document.body.textContent).not.toContain("text_verbosity");
  });

  it("sets numeric step attributes from the schema", async () => {
    await mount();
      const numberInputs = [...document.querySelectorAll<HTMLInputElement>('input[type="number"], input.th-omo-config-stepper-value')];
    expect(numberInputs.length).toBeGreaterThan(0);
    const steps = numberInputs.map((input) => input.getAttribute("step"));
    expect(steps).toContain("0.5");
    expect(steps).toContain("1");
  });

  it("names every form control for assistive technology", async () => {
    await mount();
    const controls = [...document.querySelectorAll<HTMLElement>(".th-omo-config-rjsf input, .th-omo-config-rjsf select, .th-omo-config-rjsf textarea")];
    expect(controls.length).toBeGreaterThan(0);
    const unnamed = controls.filter((control) => {
      const id = control.getAttribute("id") ?? "";
      const name = control.getAttribute("aria-label")
        ?? control.getAttribute("title")
        ?? (id === "" ? null : document.querySelector(`label[for="${id}"]`)?.textContent);
      return (name ?? "").trim() === "";
    }).map((control) => control.getAttribute("id"));
    expect(unnamed).toEqual([]);
  });

  it("uses no word-carrying icon buttons anywhere in the form", async () => {
    await mount();
    const wordy = [...document.querySelectorAll<HTMLButtonElement>(".th-omo-config-rjsf button.th-btn-icon")]
      .filter((button) => (button.textContent ?? "").trim() !== "")
      .map((button) => (button.textContent ?? "").trim());
    expect(wordy).toEqual([]);
  });

  it("opens all-scalar sections and collapses sections with nested content", async () => {
    await mount();
    const toggles = [...document.querySelectorAll<HTMLButtonElement>(".th-omo-config-section-toggle")];
    const byTitle = (title: string) => toggles.find((toggle) => toggle.querySelector(".th-omo-config-section-title")?.textContent === title);
    expect(byTitle("Session wake")?.getAttribute("aria-expanded")).toBe("true");
    const providers = byTitle("Providers");
    expect(providers?.getAttribute("aria-expanded")).toBe("false");
    await act(async () => providers?.click());
    expect(providers?.getAttribute("aria-expanded")).toBe("true");
    const nested = byTitle("Limits");
    expect(nested?.getAttribute("aria-expanded")).toBe("false");
  });

  it("labels header counts with what they count", async () => {
    await mount();
    const pillOf = (title: string) => [...document.querySelectorAll(".th-omo-config-section")]
      .find((section) => section.querySelector(".th-omo-config-section-title")?.textContent === title)
      ?.querySelector(".th-omo-config-section-count");
    expect(pillOf("Session wake")?.textContent).toBe("1 of 1 set");
    expect(pillOf("Session wake")?.classList.contains("th-omo-config-section-count--set")).toBe(true);
    expect(pillOf("Aliases")?.textContent).toBe("1 entry");
    expect(pillOf("Models")?.textContent).toBe("1 item");
    expect(pillOf("Hooks")?.textContent).toBe("1 item");
  });

  it("groups top-level scalar fields into a General card ahead of the sections", async () => {
    await mount();
    const general = document.querySelector(".th-omo-config-section--general");
    expect(general?.querySelector(".th-omo-config-section-title")?.textContent).toBe("General");
    expect(general?.querySelector("label.th-omo-config-label-text")?.textContent).toBe("Model profile");
    const root = document.querySelector(".th-omo-config-section--root");
    expect(root?.firstElementChild).toBe(general);
  });

  it("spells out switch state and labels boolean-or-text fields", async () => {
    await mount();
    const enabled = document.querySelector<HTMLButtonElement>('[role="switch"][aria-checked="true"]');
    expect(enabled?.parentElement?.querySelector(".th-omo-config-switch-state")?.textContent).toBe("On");
    await act(async () => enabled?.click());
    expect(enabled?.parentElement?.querySelector(".th-omo-config-switch-state")?.textContent).toBe("Off");
    const labels = [...document.querySelectorAll(".th-omo-config-label-text")].map((label) => label.textContent);
    expect(labels).toContain("Footer");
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
    expect(rule(".th-omo-config-card")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(rule(".th-omo-config-card > .th-omo-config-row ~ .th-omo-config-row > *")).toContain("border-block-start: 1px solid var(--th-border)");
    expect(rule(".th-omo-config-field")).toContain("min-height: 44px");
    expect(rule(".th-omo-config-label")).toContain("flex: 1");
    expect(rule(".th-omo-config-control")).toContain("max-width: none");
    expect(rule(".th-omo-config-array-item-tools")).toContain("display: flex");
    expect(css).toContain("appearance: none");
    expect(css).toContain("transform: rotate(90deg)");
    expect(css).toContain("border: 1px solid var(--th-border)");
    expect(css).toContain("background: var(--th-surface-raised)");
    expect(css).toContain("@media (max-width: 640px)");
  });
});
