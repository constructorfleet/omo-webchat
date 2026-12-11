import { readFileSync } from "node:fs";
import postcss from "postcss";
import { expect, it } from "vitest";

const stylesheet = postcss.parse(readFileSync("src/styles/chat-pane.css", "utf8"));

it("keeps the conversation in the visible area when the Run sidebar opens (issue #37)", () => {
  let width: string | undefined;

  stylesheet.walkAtRules("container", (container) => {
    if (container.params !== "chat-pane (min-width: 495px)") return;
    container.walkRules(".th-chat-pane:has(> [data-run-sidebar]) > .th-chat-main", (rule) => {
      rule.walkDecls("width", (declaration) => {
        width = declaration.value;
      });
    });
  });

  expect(width).toBe("calc(100% - var(--th-run-width))");
});
