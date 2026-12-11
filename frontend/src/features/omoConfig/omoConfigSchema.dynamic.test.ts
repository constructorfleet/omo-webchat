import { describe, expect, it } from "vitest";
import { augmentOmoConfigSchema } from "./omoConfigSchema";
import { translate } from "../../i18n";
import type { Translate } from "../../i18n";
import { isRecord } from "../../lib/chatWsParseFields";

const translateSchema: Translate = (key, vars) => translate("en", key, vars);

const MODEL_SCHEMA = {
  type: "object",
  properties: {
    model: { type: "string" },
    reasoning: { type: "string" },
    reasoningEffort: { type: "string" },
  },
};

const SCHEMA = {
  type: "object",
  properties: {
    models: { type: "object", additionalProperties: structuredClone(MODEL_SCHEMA) },
    categories: {
      type: "object",
      additionalProperties: {
        type: "object",
        properties: {
          model: { type: "string" },
          models: {
            type: "array",
            items: {
              anyOf: [
                { type: "string" },
                { type: "object", properties: { model: { type: "string" }, reasoning: { type: "string" } } },
              ],
            },
          },
          fallback_models: { type: "array", items: { type: "string" } },
          models_distribution: {
            type: "object",
            propertyNames: { type: "string" },
            additionalProperties: { type: "number" },
          },
          reasoning: { type: "string" },
          reasoningEffort: { type: "string" },
        },
      },
    },
    agents: {
      type: "object",
      additionalProperties: {
        type: "object",
        properties: {
          model: { type: "string" },
          models: { type: "array", items: { type: "string" } },
        },
      },
    },
    model_profiles: {
      type: "object",
      additionalProperties: {
        type: "object",
        properties: { models: { type: "array", items: { type: "string" } } },
      },
    },
    "[opencode]": {
      type: "object",
      properties: { models: { type: "string" } },
    },
  },
};

const MODELS = [
  {
    provider: "openai",
    modelId: "gpt-5",
    name: "GPT-5",
    reasoning: true,
    thinkingLevels: ["low", "medium", "high"],
  },
  { provider: "anthropic", modelId: "claude-haiku", name: "Claude Haiku", reasoning: false },
] as const;

const CONFIG = {
  models: {
    deep: { model: "openai/gpt-5" },
    quick: { model: "anthropic/claude-haiku" },
  },
  categories: { review: { model: "deep", fallback_models: ["quick"] } },
};

function recordAt(value: unknown, ...keys: readonly string[]): Record<string, unknown> {
  let current = value;
  for (const key of keys) {
    if (!isRecord(current)) throw new Error(`Expected object before ${key}`);
    current = current[key];
  }
  if (!isRecord(current)) throw new Error(`Expected object at ${keys.join(".")}`);
  return current;
}

function optionsAt(value: unknown, ...keys: readonly string[]): readonly Record<string, unknown>[] {
  const options = recordAt(value, ...keys)["oneOf"];
  if (!Array.isArray(options) || !options.every(isRecord)) throw new Error(`Expected oneOf at ${keys.join(".")}`);
  return options;
}

function arrayAt(value: unknown, ...keys: readonly string[]): readonly unknown[] {
  let current = value;
  for (const key of keys) {
    if (!isRecord(current)) throw new Error(`Expected object before ${key}`);
    current = current[key];
  }
  if (!Array.isArray(current)) throw new Error(`Expected array at ${keys.join(".")}`);
  return current;
}

describe("augmentOmoConfigSchema", () => {
  it("offers only authenticated provider models in user model definitions", () => {
    const schema = augmentOmoConfigSchema(SCHEMA, MODELS, CONFIG, translateSchema);
    expect(optionsAt(schema, "properties", "models", "additionalProperties", "properties", "model")).toEqual([
      {
        const: "openai/gpt-5",
        title: "GPT-5 (openai/gpt-5)",
        description: "Model available from authenticated provider openai.",
      },
      {
        const: "anthropic/claude-haiku",
        title: "Claude Haiku (anthropic/claude-haiku)",
        description: "Model available from authenticated provider anthropic.",
      },
    ]);
  });

  it("offers only user-defined aliases in native model-reference fields", () => {
    const schema = augmentOmoConfigSchema(SCHEMA, MODELS, CONFIG, translateSchema);
    const choices = [
      { const: "deep", title: "deep", description: "User-defined model alias for openai/gpt-5." },
      { const: "quick", title: "quick", description: "User-defined model alias for anthropic/claude-haiku." },
    ];
    expect(optionsAt(schema, "properties", "categories", "additionalProperties", "properties", "model")).toEqual(choices);
    expect(optionsAt(schema, "properties", "categories", "additionalProperties", "properties", "fallback_models", "items")).toEqual(choices);
    expect(arrayAt(schema, "properties", "categories", "additionalProperties", "properties", "models", "items", "anyOf")[0])
      .toEqual({
        type: "string",
        title: "Model candidates",
        description: "Choose user-defined model aliases considered for this category.",
        oneOf: choices,
      });
    expect(optionsAt(schema, "properties", "agents", "additionalProperties", "properties", "model")).toEqual(choices);
    expect(optionsAt(schema, "properties", "model_profiles", "additionalProperties", "properties", "models", "items")).toEqual(choices);
    expect(recordAt(schema, "properties", "categories", "additionalProperties", "properties", "models_distribution"))
      .toMatchObject({
        title: "Model distribution",
        propertyNames: { enum: ["deep", "quick"] },
      });
    expect(recordAt(schema, "properties", "[opencode]", "properties", "models")).toEqual({ type: "string" });
  });

  it("exposes reasoning only for supported models and known reasoning values", () => {
    const schema = augmentOmoConfigSchema(SCHEMA, MODELS, CONFIG, translateSchema);
    const modelDependencies = recordAt(
      schema,
      "properties",
      "models",
      "additionalProperties",
      "dependencies",
      "model",
    )["oneOf"];
    if (!Array.isArray(modelDependencies) || !modelDependencies.every(isRecord)) {
      throw new Error("Expected model-dependent reasoning schemas");
    }
    expect(modelDependencies).toEqual([
      {
        properties: {
          model: { enum: ["openai/gpt-5"] },
          reasoning: {
            type: "string",
            title: "Reasoning",
            description: "Set the reasoning level supported by this model.",
            enum: ["low", "medium", "high"],
          },
          reasoningEffort: {
            type: "string",
            title: "Reasoning effort",
            description: "Set the reasoning effort supported by this model.",
            enum: ["low", "medium", "high"],
          },
        },
      },
      { properties: { model: { enum: ["anthropic/claude-haiku"] } } },
    ]);

    const categoryDependencies = recordAt(
      schema,
      "properties",
      "categories",
      "additionalProperties",
      "dependencies",
      "model",
    )["oneOf"];
    if (!Array.isArray(categoryDependencies) || !categoryDependencies.every(isRecord)) {
      throw new Error("Expected alias-dependent category reasoning schemas");
    }
    expect(categoryDependencies[0]).toEqual({
      properties: {
        model: { enum: ["deep"] },
        reasoning: {
          type: "string",
          title: "Reasoning",
          description: "Set the reasoning level supported by the selected model alias.",
          enum: ["low", "medium", "high"],
        },
        reasoningEffort: {
          type: "string",
          title: "Reasoning effort",
          description: "Set the reasoning effort supported by the selected model alias.",
          enum: ["low", "medium", "high"],
        },
      },
    });
  });
});
