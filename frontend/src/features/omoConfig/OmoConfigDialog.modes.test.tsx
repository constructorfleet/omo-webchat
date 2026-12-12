import { act } from "react";
import { describe, expect, it } from "vitest";
import { configDialogHarness as h } from "./OmoConfigDialog.testHarness";

const POPULATED_CONFIG = `{
  "$schema": "https://raw.githubusercontent.com/code-yeongyu/oh-my-openagent/dev/assets/omo.schema.json",
  "categories": {
    "fast": {
      "model": "openai/gpt-4o-mini",
      "variant": "fast",
      "fallback_models": ["anthropic/claude-3-5-haiku"]
    },
    "deep": {
      "model": "anthropic/claude-3-5-sonnet",
      "variant": "high",
      "fallback_models": ["openai/gpt-4o-mini"]
    }
  },
  "agents": {
    "build": {
      "description": "Build and test application changes.",
      "model": "openai/gpt-4o-mini",
      "temperature": 0.25
    },
    "review": {
      "description": "Review changes against project constraints.",
      "model": "anthropic/claude-3-5-sonnet",
      "variant": "high"
    }
  },
  "disabled_skills": ["legacy-review", "unused-planner"],
  "session_wake": { "same_device": false, "wake_limit": 3 },
  "formatOnMutation": { "mode": "best-effort", "languages": { "typescript": true } },
  "futureOption": { "nested": { "retain": true } }
}
`;

const MODEL_OPTIONS_CONFIG = `{
  "models": {
    "deep": { "model": "openai/gpt-5", "reasoning": "high" },
    "quick": { "model": "anthropic/claude-3-5-sonnet" }
  },
  "categories": {
    "review": {
      "model": "deep",
      "models": ["deep", "quick"],
      "fallback_models": ["quick"]
    }
  }
}`;

function inputWithValue(value: string): HTMLInputElement {
  const inputs = [...document.querySelectorAll<HTMLInputElement>(".th-omo-config-rjsf input")];
  const input = inputs
    .find((candidate) => candidate.value === value);
  if (input === undefined) {
    const form = document.querySelector("#th-omo-config-rjsf");
    throw new Error(
      `Missing input with value ${value}; found: ${inputs.map((candidate) => candidate.value).join(", ")}; form: ${form?.innerHTML.slice(0, 800)}`,
    );
  }
  return input;
}

async function editInput(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function selectOptions(): readonly (readonly string[])[] {
  const selects = [...document.querySelectorAll<HTMLSelectElement>(".th-omo-config-rjsf select")]
    .map((select) => [...select.options]
      .map((option) => option.textContent ?? "")
      .filter((label) => label !== ""));
  const segmented = [...document.querySelectorAll(".th-omo-config-rjsf [role=\"radiogroup\"]")]
    .map((group) => [...group.querySelectorAll('[role="radio"]')]
      .map((option) => option.textContent ?? "")
      .filter((label) => label !== ""));
  return [...selects, ...segmented];
}

describe("OmoConfigDialog editor modes", () => {
  it("offers authenticated provider models and configured aliases in form controls", async () => {
    h.setContent(MODEL_OPTIONS_CONFIG);
    h.setModelCatalog([
      {
        provider: "openai",
        modelId: "gpt-5",
        name: "GPT-5",
        reasoning: true,
        thinkingLevels: ["low", "medium", "high"],
      },
      {
        provider: "anthropic",
        modelId: "claude-3-5-sonnet",
        name: "Claude 3.5 Sonnet",
        reasoning: false,
      },
    ]);
    await h.mount();

    const choices = selectOptions();
    expect(choices).toContainEqual([
      "GPT-5 (openai/gpt-5)",
      "Claude 3.5 Sonnet (anthropic/claude-3-5-sonnet)",
    ]);
    expect(choices).toContainEqual(["deep", "quick"]);
    expect(choices).toContainEqual(["low", "medium", "high"]);
  });

  it("renders realistic category and agent values in form inputs", async () => {
    h.setContent(POPULATED_CONFIG);
    await h.mount();

    expect(inputWithValue("openai/gpt-4o-mini").value).toBe("openai/gpt-4o-mini");
    expect(inputWithValue("anthropic/claude-3-5-haiku").value).toBe("anthropic/claude-3-5-haiku");
    expect(inputWithValue("anthropic/claude-3-5-sonnet").value).toBe("anthropic/claude-3-5-sonnet");
    expect(inputWithValue("0.25").value).toBe("0.25");
    expect(inputWithValue("Build and test application changes.").value).toBe("Build and test application changes.");
    expect(inputWithValue("Review changes against project constraints.").value).toBe("Review changes against project constraints.");
  });

  it("updates both JSON and YAML code views after a form edit", async () => {
    h.setContent(POPULATED_CONFIG);
    await h.mount();
    await editInput(inputWithValue("openai/gpt-4o-mini"), "openai/gpt-4.1");
    await h.openCodeMode();
    expect(h.editor().value).toContain("\"model\": \"openai/gpt-4.1\"");

    await h.selectCodeFormat("yaml");
    expect(h.editor().value).toContain("model: openai/gpt-4.1");
  });

  it("saves Form data as JSONC and retains unknown data passed through by RJSF", async () => {
    h.setContent(POPULATED_CONFIG);
    await h.mount();
    await editInput(inputWithValue("openai/gpt-4o-mini"), "openai/gpt-4.1");
    await act(async () => h.button("Save").click());

    const saved = JSON.parse(h.savedContent() ?? "") as {
      categories: { fast: { model: string } };
      futureOption?: { nested: { retain: boolean } };
    };
    expect(saved.categories.fast.model).toBe("openai/gpt-4.1");
    expect(saved.futureOption).toEqual({ nested: { retain: true } });
  });

  it("saves YAML code edits as JSONC", async () => {
    h.setContent(POPULATED_CONFIG);
    await h.mount();
    await h.openCodeMode();
    await h.selectCodeFormat("yaml");
    h.type(h.editor().value.replace("model: openai/gpt-4o-mini", "model: openai/gpt-4.1"));
    await act(async () => h.button("Save").click());

    const saved = JSON.parse(h.savedContent() ?? "") as { categories: { fast: { model: string } } };
    expect(saved.categories.fast.model).toBe("openai/gpt-4.1");
  });

  it("blocks saving invalid YAML and shows the parser error", async () => {
    await h.mount();
    await h.openCodeMode();
    await h.selectCodeFormat("yaml");
    h.type("service: [unterminated");

    expect(h.button("Save").disabled).toBe(true);
    expect(document.querySelector(".th-omo-config-code-error")?.textContent).toContain("Flow sequence");
  });
});
