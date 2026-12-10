import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Layout contract for the goal shelf's shrink behaviour inside .th-chat-main.
 *
 * .th-chat-main is a clipped flex column. The goal shelf must yield panel
 * height while preserving its summary bar, and its focus treatment must stay
 * visible inside the clipped bounds.
 */

const chatPane = readFileSync("src/styles/chat-pane.css", "utf8");

const ruleBody = (css: string, selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
};

const declarationValue = (body: string, property: string): string => {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return body.match(new RegExp(`(?:^|;)\\s*${escaped}\\s*:\\s*([^;}]*)`, "i"))?.[1]?.trim() ?? "";
};

const compactCss = (value: string): string => value.replace(/\s+/g, "");

/** Bar pill: secondary line box + vertical padding + 1px borders (the goal
 *  shelf has no tab strip of its own). */
const BAR_ROW_HEIGHT_FLOOR = compactCss(
  "calc(var(--th-type-secondary-size) * var(--th-type-secondary-line) + var(--th-space-1) + var(--th-space-1) + 2px)",
);

const shelfMinHeightFloorViolations = (shelf: string): string[] => {
  const minHeight = declarationValue(shelf, "min-height");
  if (compactCss(minHeight) !== BAR_ROW_HEIGHT_FLOOR) {
    return [
      `chat-pane.css .th-goal-shelf min-height is "${minHeight || "missing"}"; ` +
        "expected the bar-row height floor (secondary size * line-height + " +
        "space-1 + space-1 + 2px borders) so the bar never collapses",
    ];
  }
  return [];
};

describe("goal shelf shrink contract", () => {
  it("makes .th-goal-shelf a shrinkable flex column floored at the bar-row height (never flex: none)", () => {
    const shelf = ruleBody(chatPane, ".th-goal-shelf");
    const violations: string[] = [];
    if (declarationValue(shelf, "display").toLowerCase() !== "flex") {
      violations.push("chat-pane.css .th-goal-shelf is not display: flex");
    }
    if (declarationValue(shelf, "flex-direction").toLowerCase() !== "column") {
      violations.push("chat-pane.css .th-goal-shelf is not flex-direction: column");
    }
    violations.push(...shelfMinHeightFloorViolations(shelf));
    // Shrinkability: the flex shorthand must declare shrink 1 (flex: 0 1
    // auto). flex: none - or any shrink-0 form - re-creates the
    // composer-overflow blocker under .th-chat-main's clipping.
    if (declarationValue(shelf, "flex") !== "0 1 auto") {
      violations.push(
        `chat-pane.css .th-goal-shelf flex is ` +
          `"${declarationValue(shelf, "flex") || "missing"}"; ` +
          "it must stay shrinkable (flex: 0 1 auto), never flex: none",
      );
    }
    expect(violations).toEqual([]);
  });

  it("keeps the goal bar row non-shrinking with flex: none", () => {
    const row = ruleBody(chatPane, ".th-goal-shelf .th-activity-bar-row");
    const violations: string[] = [];
    if (declarationValue(row, "flex") !== "none") {
      violations.push(
        `chat-pane.css .th-goal-shelf .th-activity-bar-row flex is ` +
          `"${declarationValue(row, "flex") || "missing"}"; the bar must keep flex: none`,
      );
    }
    expect(violations).toEqual([]);
  });

  it("keeps .th-goal-panel scrollable at a 40vh cap while allowing it to shrink", () => {
    const panel = ruleBody(chatPane, ".th-goal-panel");
    const violations: string[] = [];
    if (declarationValue(panel, "overflow-y").toLowerCase() !== "auto") {
      violations.push(
        `chat-pane.css .th-goal-panel overflow-y is ` +
          `"${declarationValue(panel, "overflow-y") || "missing"}"; expected auto`,
      );
    }
    if (declarationValue(panel, "max-height") !== "40vh") {
      violations.push(
        `chat-pane.css .th-goal-panel max-height is ` +
          `"${declarationValue(panel, "max-height") || "missing"}"; expected 40vh`,
      );
    }
    if (declarationValue(panel, "min-height") !== "0") {
      violations.push(
        `chat-pane.css .th-goal-panel min-height is ` +
          `"${declarationValue(panel, "min-height") || "missing"}"; expected 0`,
      );
    }
    expect(violations).toEqual([]);
  });

  it("floors .th-goal-shelf min-height at the bar row (collapsed and expanded) AND clips with overflow: hidden", () => {
    const shelf = ruleBody(chatPane, ".th-goal-shelf");
    const violations: string[] = [];
    // Floor applies on the shelf itself, so both collapsed (bar only) and
    // expanded (bar + panel) keep the bar row; only the panel yields.
    violations.push(...shelfMinHeightFloorViolations(shelf));
    if (/\.th-goal-(?:shelf|bar)\[aria-expanded[^\]]*\][^{]*\{[^}]*min-height/i.test(chatPane)) {
      violations.push(
        "chat-pane.css must not override .th-goal-shelf min-height by aria-expanded; " +
          "the bar-row floor applies in collapsed and expanded states",
      );
    }
    // Clipping: once the shelf yields height, its bar and panel content
    // would otherwise render outside the box over later column siblings.
    if (declarationValue(shelf, "overflow").toLowerCase() !== "hidden") {
      violations.push(
        `chat-pane.css .th-goal-shelf overflow is ` +
          `"${declarationValue(shelf, "overflow") || "missing"}"; ` +
          "a squeezed shelf must clip (overflow: hidden) instead of painting over the status strip and composer",
      );
    }
    expect(violations).toEqual([]);
  });

  it("draws the goal button focus outline inside the clipped shelf in either aria-expanded state", () => {
    const focus = ruleBody(chatPane, ".th-goal-bar:focus-visible");
    const violations: string[] = [];
    if (declarationValue(focus, "outline-offset") !== "-2px") {
      violations.push(
        `chat-pane.css .th-goal-bar:focus-visible outline-offset is ` +
          `"${declarationValue(focus, "outline-offset") || "missing"}"; expected -2px`,
      );
    }
    // The selector must not depend on aria-expanded, otherwise one shelf state
    // can silently lose its visible keyboard focus treatment.
    if (chatPane.includes('.th-goal-bar[aria-expanded="true"]:focus-visible') ||
        chatPane.includes('.th-goal-bar[aria-expanded="false"]:focus-visible')) {
      violations.push("goal focus treatment must apply regardless of aria-expanded state");
    }
    expect(violations).toEqual([]);
  });

});
