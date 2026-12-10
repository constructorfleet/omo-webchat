import { describe, expect, it } from "vitest";
import { fileKindOf } from "./fileKinds";

describe("fileKindOf", () => {
  it("maps well-known text files to Monaco languages", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["a.tsx", "typescript"], ["a.jsx", "javascript"], ["a.jsonc", "json"], ["README.md", "markdown"],
      ["a.scss", "scss"], ["a.go", "go"], ["a.py", "python"], ["a.rs", "rust"], ["a.kt", "kotlin"],
      ["a.h", "cpp"], ["run.sh", "shell"], ["a.yml", "yaml"], ["Cargo.toml", "ini"], ["q.sql", "sql"],
      ["Dockerfile", "dockerfile"], ["Makefile", "plaintext"], [".gitignore", "plaintext"], ["a.xml", "xml"],
    ];
    for (const [name, language] of cases) expect(fileKindOf(name), name).toEqual({ kind: "text", language });
  });

  it("routes media, binaries, and unknown files", () => {
    expect(fileKindOf("logo.SVG")).toEqual({ kind: "image" });
    expect(fileKindOf("a.avif")).toEqual({ kind: "image" });
    expect(fileKindOf("a.mov")).toEqual({ kind: "video" });
    expect(fileKindOf("a.mp3")).toEqual({ kind: "audio" });
    expect(fileKindOf("a.zip")).toEqual({ kind: "binary" });
    expect(fileKindOf("a.weird")).toEqual({ kind: "probe" });
    expect(fileKindOf("LICENSE")).toEqual({ kind: "text", language: "plaintext" });
  });
});
