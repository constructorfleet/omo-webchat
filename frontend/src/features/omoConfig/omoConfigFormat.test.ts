import { describe, expect, it } from "vitest";
import { parseOmoConfig } from "./omoConfigFormat";

describe("omoConfigFormat", () => {
  it("reports invalid JSONC when code contains a syntax error", () => {
    const parsed = parseOmoConfig("{ broken", "json");

    expect(parsed.value).toBeNull();
    expect(parsed.errors).toEqual(["Invalid JSON configuration."]);
  });

  it("reports YAML parser errors instead of accepting a partial document", () => {
    const parsed = parseOmoConfig("service: [unterminated", "yaml");

    expect(parsed.value).toBeNull();
    expect(parsed.errors.length).toBeGreaterThan(0);
  });

});
