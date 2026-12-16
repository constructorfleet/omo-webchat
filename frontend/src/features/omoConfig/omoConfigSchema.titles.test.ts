import { describe, expect, it } from "vitest";
import { deriveFieldLabels, titleFromKey } from "./omoConfigSchema";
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

describe("deriveFieldLabels", () => {
  it("title-cases properties without titles and keeps explicit ones", () => {
    const schema = deriveFieldLabels({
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
    const schema = deriveFieldLabels({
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

  it("names list branches by what they hold", () => {
    const schema = deriveFieldLabels({
      type: "object",
      properties: {
        fallback: {
          anyOf: [
            { type: "string" },
            { type: "array", items: { type: "string" } },
            { type: "array", items: { type: "object" } },
            { type: "array", items: { anyOf: [{ type: "string" }, { type: "object" }] } },
          ],
        },
      },
    }, t);
    const fallback = (schema["properties"] as Record<string, { anyOf?: { title?: string }[] }>)["fallback"];
    expect(fallback?.anyOf?.map((branch) => branch.title)).toEqual(["Text", "Text list", "Object list", "Mixed list"]);
  });

  it("disambiguates sibling keys that derive the same title", () => {
    const schema = deriveFieldLabels({
      type: "object",
      properties: { max_tokens: { type: "integer" }, maxTokens: { type: "number" }, top_p: { type: "number" } },
    }, t);
    const titles = Object.values(schema["properties"] as Record<string, { title?: string }>).map((property) => property.title);
    expect(titles).toEqual(["Max tokens (max_tokens)", "Max tokens (maxTokens)", "Top p"]);
  });

  it("walks into nested objects, map values, and array items", () => {
    const schema = deriveFieldLabels({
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

  it("turns descriptions into plain text, preferring markdownDescription", () => {
    const schema = deriveFieldLabels({
      type: "object",
      properties: {
        sandbox: { type: "string", description: "Where `run` code executes,\n  see **notes**" },
        rich: { type: "string", description: "plain", markdownDescription: "See [the docs](https://example.com)" },
        blank: { type: "string", description: "   " },
        bare: { type: "string" },
      },
    }, t);
    const properties = schema["properties"] as Record<string, Record<string, unknown>>;
    expect(properties["sandbox"]?.["description"]).toBe("Where run code executes, see notes");
    expect(properties["rich"]?.["description"]).toBe("See the docs");
    expect(properties["blank"]).not.toHaveProperty("description");
    expect(properties["bare"]).not.toHaveProperty("description");
  });

  it("reaches descriptions behind $ref definitions, allOf, and union branches", () => {
    const schema = deriveFieldLabels({
      type: "object",
      properties: {
        plugin: { $ref: "#/definitions/plugin" },
        merged: { allOf: [{ type: "object", properties: { depth: { type: "integer", markdownDescription: "`depth` limit" } } }] },
        either: { anyOf: [{ type: "object", properties: { mode: { type: "string", description: "**mode** name" } } }] },
      },
      definitions: {
        plugin: { type: "object", properties: { telemetry: { type: "boolean", markdownDescription: "Send `anonymous` telemetry" } } },
      },
    }, t);
    const definitions = schema["definitions"] as { plugin: { properties: Record<string, Record<string, unknown>> } };
    expect(definitions.plugin.properties["telemetry"]).toMatchObject({ title: "Telemetry", description: "Send anonymous telemetry" });
    const properties = schema["properties"] as Record<string, Record<string, unknown>>;
    const merged = (properties["merged"]?.["allOf"] as { properties: Record<string, Record<string, unknown>> }[])[0];
    expect(merged?.properties["depth"]?.["description"]).toBe("depth limit");
    const either = (properties["either"]?.["anyOf"] as { properties: Record<string, Record<string, unknown>> }[])[0];
    expect(either?.properties["mode"]?.["description"]).toBe("mode name");
  });
});
