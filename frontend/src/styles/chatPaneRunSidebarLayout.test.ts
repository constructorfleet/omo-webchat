import { readFileSync } from "node:fs";
import postcss from "postcss";
import { expect, it } from "vitest";

const pane = postcss.parse(readFileSync("src/styles/chat-pane.css", "utf8"));
const run = postcss.parse(readFileSync("src/styles/run-sidebar.css", "utf8"));

it("keeps the conversation in the visible area when the Run sidebar opens (issue #37)", () => {
  const value = (sheet: postcss.Root, selector: string, property: string): string | undefined => {
    let result: string | undefined;
    sheet.walkRules(selector, (rule) => {
      if (rule.parent?.type === "atrule") return;
      rule.walkDecls(property, (declaration) => { result = declaration.value; });
    });
    return result;
  };
  expect(value(pane, ".th-chat-pane", "flex-direction")).toBe("row");
  expect(value(pane, ".th-chat-column", "flex")).toBe("1 1 auto");
  expect(value(pane, ".th-chat-column", "min-width")).toBe("0");
  expect(value(run, ".th-run", "flex")).toBe("none");
  expect(value(run, ".th-run", "width")).toBe("var(--th-run-width, var(--th-run-w))");
});
