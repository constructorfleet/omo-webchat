import { readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";

const read = (name: string): string => readFileSync(`src/styles/${name}.css`, "utf8");

function declaration(css: string, selector: string, property: string): string | undefined {
  let value: string | undefined;
  postcss.parse(css).walkRules((rule) => {
    if (rule.parent?.type === "atrule") return;
    if (rule.selector !== selector) return;
    rule.walkDecls(property, (decl) => {
      value = decl.value;
    });
  });
  return value;
}

describe("issue #60 pane frame: Run and Files never cover the pane header", () => {
  it("anchors both body regions below the header without overlaying the wide chat column", () => {
    const run = read("run-sidebar");
    expect(declaration(run, ".th-run", "position")).toBe("relative");
    expect(declaration(run, ".th-run", "flex")).toBe("none");
    expect(declaration(run, ".th-run", "align-self")).toBe("flex-end");
    expect(declaration(run, ".th-run", "height")).toBe("calc(100% - var(--th-topbar-h))");
    const runCoarse = run.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(runCoarse).toMatch(/\.th-run\s*\{[^}]*height:\s*calc\(100% - var\(--th-topbar-h\) - 1px\)/);

    const files = read("file-browser");
    expect(declaration(files, ".th-files", "top")).toBe("var(--th-topbar-h)");
    const filesCoarse = files.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(filesCoarse).toMatch(/\.th-files\s*\{[^}]*top:\s*calc\(var\(--th-topbar-h\) \+ 1px\)/);
  });

  it("sizes the header band from the topbar token and reserves the coarse 1px on both header and regions", () => {
    const pane = read("chat-pane");
    expect(declaration(pane, ".th-chat-pane .th-termhead", "height")).toBe("var(--th-topbar-h)");
    const coarse = read("terminal-header").match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(coarse).toMatch(/\.th-chat-pane \.th-termhead\.th-termhead\.th-termhead\s*\{[^}]*height:\s*calc\(var\(--th-topbar-h\) \+ 1px\)/);
  });

  it("keeps the narrow Run and Files regions full-width replacements of the body, not the pane", () => {
    for (const [file, selector, expectedTop] of [
      ["run-sidebar", ".th-run", "var(--th-topbar-h)"],
      ["file-browser", ".th-files", undefined],
    ] as const) {
      let width: string | undefined;
      postcss.parse(read(file)).walkAtRules("container", (atRule) => {
        if (atRule.parent?.type !== "root") return;
        if (atRule.params !== "chat-pane (max-width: 494px)") return;
        atRule.walkRules(selector, (rule) => rule.walkDecls("width", (decl) => { width = decl.value; }));
      });
      expect(width, `${selector} narrow width`).toBe("100%");
      let narrowTop: string | undefined;
      postcss.parse(read(file)).walkAtRules("container", (atRule) => {
        if (atRule.parent?.type !== "root") return;
        if (atRule.params !== "chat-pane (max-width: 494px)") return;
        atRule.walkRules(selector, (rule) => rule.walkDecls("top", (decl) => { narrowTop = decl.value; }));
      });
      expect(narrowTop).toBe(expectedTop);
    }
  });
});
