import { describe, expect, it } from "vitest";
import { deriveMissingTitles, titleFromKey } from "./omoConfigSchema";
import { translate } from "../../i18n";
import type { Translate } from "../../i18n";

const t: Translate = (key, vars) => translate("en", key, vars);

describe("titleFromKey", () => {
  it("splits camelCase and snake_case into a title-cased label", () => {
    expect(titleFromKey("textVerbosity")).toBe("Text verbosity");
    expect(titleFromKey("residency_max_children")).toBe("Residency max children");
    expect(titleFromKey("apiKey")).toBe("Api key");
    expect(titleFromKey("already titled")).toBe("Already titled");
  });

  it("returns the key untouched when nothing splits", () => {
    expect(titleFromKey("id")).toBe("Id");
    expect(titleFromKey("")).toBe("");
  });
});

describe("deriveMissingTitles", () => {
  it("title-cases properties without titles and keeps explicit ones", () => {
    const schema = deriveMissingTitles({
      type: "object",
      properties: {
        textVerbosity: { type: "string" },
        keepMe: { type: "string", title: "Custom title" },
      },
    }, t);
    expect(schema["properties"]).toEqual({
      textVerbosity: { type: "string", title: "Text verbosity" },
      keepMe: { type: "string", title: "Custom title" },
    });
  });

  it("labels union branches from their content instead of Option N", () => {
    const schema = deriveMissingTitles({
      type: "object",
      properties: {
        retry: {
          anyOf: [
            { type: "integer" },
            { type: "string", const: "unlimited" },
            { type: "object", properties: { name: { type: "string" } } },
          ],
        },
        viaOneOf: {
          oneOf: [
            { type: "string", title: "Kept" },
            { type: "array" },
          ],
        },
      },
    }, t);
    const properties = schema["properties"] as Record<string, Record<string, unknown>>;
    const retry = (properties["retry"] ?? {}) as { anyOf?: { title?: string }[] };
    expect(retry["anyOf"]?.map((branch) => branch.title)).toEqual(["Number", "Unlimited", "Object"]);
    const viaOneOf = (properties["viaOneOf"] ?? {}) as { oneOf?: { title?: string }[] };
    expect(viaOneOf["oneOf"]?.map((branch) => branch.title)).toEqual(["Kept", "List"]);
  });

  it("walks into nested objects, map values, and array items", () => {
    const schema = deriveMissingTitles({
      type: "object",
      properties: {
        outer: {
          type: "object",
          properties: { innerValue: { type: "boolean" } },
        },
        registry: {
          type: "object",
          additionalProperties: { type: "object", properties: { hookPath: { type: "string" } } },
        },
        queue: { type: "array", items: { type: "object", properties: { itemWeight: { type: "number" } } } },
      },
    }, t);
    const properties = schema["properties"] as Record<string, Record<string, unknown>>;
    const outer = (properties["outer"] ?? {}) as { properties?: Record<string, { title?: string }> };
    expect(outer["properties"]?.["innerValue"]?.title).toBe("Inner value");
    const additional = (properties["registry"] ?? {}) as { additionalProperties?: Record<string, unknown> };
    const additionalProperties = ((additional["additionalProperties"] ?? {}) as { properties?: Record<string, { title?: string }> })["properties"];
    expect(additionalProperties?.["hookPath"]?.title).toBe("Hook path");
    const items = ((properties["queue"] ?? {}) as { items?: Record<string, unknown> })["items"];
    const itemProperties = ((items ?? {}) as { properties?: Record<string, { title?: string }> })["properties"];
    expect(itemProperties?.["itemWeight"]?.title).toBe("Item weight");
  });
});
