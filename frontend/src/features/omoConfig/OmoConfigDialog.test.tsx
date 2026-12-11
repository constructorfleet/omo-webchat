import { act } from "react";
import { describe, expect, it } from "vitest";
import { configDialogHarness as h, TEST_SCHEMA } from "./OmoConfigDialog.testHarness";

describe("OmoConfigDialog", () => {
  it("loads and saves the signed-in user's config through the user endpoint", async () => {
    h.setContent(`{
  "categories": {
    "quick": { "model": "anthropic/claude-sonnet-4-5", "variant": "high" },
    "deep": { "model": "openai/gpt-5.1", "fallback_models": ["anthropic/claude-sonnet-4-5"] }
  },
  "agents": {
    "reviewer": { "model": "openai/gpt-5.1", "temperature": 0.2 }
  },
  "disabled_skills": ["experimental-tool"]
}`);
    await h.mountUser();
    expect(h.configFetches()).toBe(1);
    expect(document.body.textContent).toContain("Personal omo config");
    expect(document.body.textContent).toContain("/home/member/.omo/omo.jsonc");

    await h.openCodeMode();
    h.type(`${h.editor().value}\n`);
    await act(async () => h.button("Save").click());

    expect(h.savedContent()).toContain('"anthropic/claude-sonnet-4-5"');
    expect(h.configFetches()).toBe(2);
  });

  it("loads once despite a fresh scope object each render, then saves with the read revision", async () => {
    await h.mount();
    expect(h.configFetches()).toBe(1);
    await h.openCodeMode();
    expect(h.editor().value).toBe("{\n}\n");
    expect(h.getSchema()).toEqual(TEST_SCHEMA);
    expect(document.body.textContent).toContain("/p/.omo/omo.jsonc");
    expect(h.button("Save").disabled).toBe(true);

    h.type("{ \"categories\": {} }");
    await act(async () => h.button("Save").click());

    expect(h.savedContent()).toBe("{ \"categories\": {} }");
    expect(document.querySelector(".th-provider-notice")?.textContent).toBe("Saved.");
    expect(h.button("Save").disabled).toBe(true);
    expect(h.configFetches()).toBe(2);
  });

  it("starts a missing file from the schema template", async () => {
    h.setContent(null);
    await h.mount();
    await h.openCodeMode();

    expect(h.editor().value).toContain("\"$schema\"");
    expect(document.body.textContent).toContain("new file");
  });

  it("blocks saving while JSON diagnostics report syntax errors", async () => {
    await h.mount();
    await h.openCodeMode();
    h.setEditorDiagnostics(2, 0);
    h.type("{ broken");

    expect(h.button("Save").disabled).toBe(true);
    expect(document.body.textContent).toContain("Fix 2 syntax error(s) to save.");

    h.setEditorDiagnostics(0, 1);
    h.type("{ \"unknown\": 1 }");
    expect(h.button("Save").disabled).toBe(false);
    expect(document.body.textContent).toContain("1 schema warning(s)");
  });

  it("offers a reload when the file changed on disk", async () => {
    await h.mount();
    await h.openCodeMode();
    h.setContent(null);
    h.type("{ \"mine\": true }");
    await act(async () => h.button("Save").click());

    expect(document.querySelector("[role=alert]")?.textContent).toContain("changed since you opened it");
  });

  it("asks before discarding unsaved edits on close", async () => {
    await h.mount();
    await h.openCodeMode();
    h.type("{ \"draft\": true }");
    const close = document.querySelector<HTMLButtonElement>("#th-omo-config-dialog .th-modal-close");
    await act(async () => close?.click());

    const confirm = [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((candidate) => candidate.textContent === "Discard");
    expect(confirm).toBeDefined();
  });
});
