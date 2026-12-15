import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAppConfig } from "../../app-config";
import { I18nContext } from "../../i18n";
import { OmoConfigForm } from "./OmoConfigForm";

const SCHEMA = {
  type: "object",
  properties: {
    computer: {
      type: "object",
      description: "Experimental computer use",
      properties: {
        run_sandbox: { type: "string", description: "Where `run` code executes (default: vm)" },
        enabled: { type: "boolean", description: "Register the computer tool" },
        retries: { type: "integer", markdownDescription: "How many **retries** to allow" },
        label: { type: "string" },
      },
    },
    "[opencode]": { $ref: "#/definitions/opencode" },
  },
  definitions: {
    opencode: {
      type: "object",
      properties: { telemetry: { type: "boolean", description: "Enable anonymous telemetry" } },
    },
  },
};

let root: Root;
let container: HTMLDivElement;

function Harness(): React.ReactElement {
  const config = useAppConfig();
  return (
    <I18nContext.Provider value={config}>
      <OmoConfigForm value={{ computer: { run_sandbox: "vm" } }} schema={SCHEMA} onChange={() => undefined} />
    </I18nContext.Provider>
  );
}

async function mount(): Promise<void> {
  await act(async () => root.render(<Harness />));
  await act(async () => {
    for (let pass = 0; pass < 4; pass += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function controlFor(labelText: string): HTMLElement {
  const label = Array.from(container.querySelectorAll<HTMLLabelElement>("label.th-omo-config-label-text"))
    .find((candidate) => candidate.textContent === labelText);
  const control = label === undefined ? null : document.getElementById(label.htmlFor);
  if (control === null) throw new Error(`no control labelled ${labelText}`);
  return control;
}

function descriptionOf(control: HTMLElement): string | null {
  const ids = control.getAttribute("aria-describedby");
  if (ids === null) return null;
  return ids.split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("OmoConfigForm field descriptions", () => {
  it("shows plain-text descriptions as helper text wired to each control", async () => {
    await mount();
    expect(descriptionOf(controlFor("Run sandbox"))).toBe("Where run code executes (default: vm)");
    expect(descriptionOf(controlFor("Enabled"))).toBe("Register the computer tool");
    expect(descriptionOf(controlFor("Retries"))).toBe("How many retries to allow");
    const helper = container.querySelector(".th-omo-config-label-desc");
    expect(helper?.closest(".th-omo-config-label")).not.toBeNull();
  });

  it("resolves descriptions through $ref and renders nothing when the schema has none", async () => {
    await mount();
    expect(descriptionOf(controlFor("Telemetry"))).toBe("Enable anonymous telemetry");
    const plain = controlFor("Label");
    expect(plain.hasAttribute("aria-describedby")).toBe(false);
    expect(plain.closest(".th-omo-config-field")?.querySelector(".th-omo-config-label-desc")).toBeNull();
    expect(container.querySelectorAll(".th-omo-config-label-desc")).toHaveLength(4);
  });
});
