import { parse } from "jsonc-parser";
import { describe, expect, it } from "vitest";
import { buildModelRows, exclusionMatches, readExcludedModels, setModelExcluded } from "./modelExclusions";

const commented = `{
  // keep me
  "categories": { "quick": { "model": "openai/gpt-5.1" } },
  "exclude_models": [
    "openai/gpt-4o", // legacy
    "claude-fable-*"
  ]
}
`;

describe("modelExclusions", () => {
  it("matches provider/model entries, bare model ids and * patterns like omo", () => {
    expect(exclusionMatches("openai/gpt-4o", "openai", "gpt-4o")).toBe(true);
    expect(exclusionMatches("openai/gpt-4o", "azure", "gpt-4o")).toBe(false);
    expect(exclusionMatches("gpt-4o", "azure", "gpt-4o")).toBe(true);
    expect(exclusionMatches("claude-fable-*", "anthropic", "claude-fable-5")).toBe(true);
    expect(exclusionMatches("anthropic/*", "anthropic", "claude-opus-5")).toBe(true);
    expect(exclusionMatches("anthropic/*", "openai", "gpt-5.1")).toBe(false);
    expect(exclusionMatches("gpt-5.1", "openai", "gpt-501")).toBe(false);
  });

  it("reads entries and refuses configs it cannot edit safely", () => {
    expect(readExcludedModels(commented)).toEqual(["openai/gpt-4o", "claude-fable-*"]);
    expect(readExcludedModels("{}")).toEqual([]);
    expect(readExcludedModels('{ "exclude_models": "openai/gpt-4o" }')).toBeNull();
    expect(readExcludedModels("{ broken")).toBeNull();
  });

  it("appends an exclusion without losing comments", () => {
    const next = setModelExcluded(commented, "anthropic", "claude-opus-5", true);
    expect(next).toContain("// keep me");
    expect(next).toContain("// legacy");
    expect(readExcludedModels(next)).toEqual(["openai/gpt-4o", "claude-fable-*", "anthropic/claude-opus-5"]);
    expect(setModelExcluded(next, "anthropic", "claude-opus-5", true)).toBe(next);
  });

  it("creates the key when absent and drops it with its last entry", () => {
    const created = setModelExcluded('{\n  "$schema": "x"\n}\n', "openai", "gpt-5.1", true);
    expect(parse(created)).toEqual({ $schema: "x", exclude_models: ["openai/gpt-5.1"] });
    expect(parse(setModelExcluded(created, "openai", "gpt-5.1", false))).toEqual({ $schema: "x" });
  });

  it("removes every exact entry for a model but leaves patterns alone", () => {
    const content = '{ "exclude_models": ["gpt-4o", "claude-*", "openai/gpt-4o"] }';
    expect(readExcludedModels(setModelExcluded(content, "openai", "gpt-4o", false))).toEqual(["claude-*"]);
    expect(setModelExcluded('{ "exclude_models": ["a/b", "c/d"] }', "c", "d", false)).toBe('{ "exclude_models": ["a/b"] }');
    const kept = setModelExcluded(commented, "openai", "gpt-4o", false);
    expect(kept).toContain("// keep me");
    expect(readExcludedModels(kept)).toEqual(["claude-fable-*"]);
  });

  it("lists catalog models and excluded entries the catalog no longer has", () => {
    const rows = buildModelRows(
      [
        { provider: "openai", modelId: "gpt-4o", name: "GPT-4o" },
        { provider: "anthropic", modelId: "claude-fable-5" },
        { provider: "anthropic", modelId: "claude-opus-5", name: "Opus" },
      ],
      ["openai/gpt-4o", "claude-fable-*", "google/gemini-3"],
    );
    expect(rows.map((row) => [row.key, row.excluded, row.pattern])).toEqual([
      ["anthropic/claude-fable-5", true, "claude-fable-*"],
      ["anthropic/claude-opus-5", false, null],
      ["google/gemini-3", true, null],
      ["openai/gpt-4o", true, null],
    ]);
  });
});
