import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Issue #119: settings row actions must stay obvious. main.tsx loads
 * settings-dialog.css before form-controls.css, so a bare `.th-settings-item`
 * rule loses the cascade to `.th-btn` and its 16px horizontal padding crushes
 * the icon to a 2px sliver. The fix must out-specify `.th-btn` and keep the
 * visible name at normal widths.
 */
const css = readFileSync("src/styles/settings-dialog.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const rule = (selector: string): string => {
  for (const match of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const selectors = (match[1] ?? "").split(",").map((part) => part.trim());
    if (selectors.includes(selector)) return match[2] ?? "";
  }
  return "";
};

describe("settings row action contract", () => {
  it("out-specifies .th-btn so the action keeps a usable content box", () => {
    const item = rule(".th-btn.th-settings-item");
    expect(item).toContain("padding: 0 var(--th-space-2)");
    expect(item).toContain("width: auto");
    expect(item).toContain("height: 32px");
    expect(item).toContain("gap: var(--th-space-1)");
  });

  it("keeps the visible name and only hides it on narrow viewports", () => {
    expect(rule(".th-settings-item-label")).toContain("display: inline");
    const narrow = css.slice(css.indexOf("@media (max-width: 480px)"));
    expect(narrow).toContain(".th-settings-item-label");
    expect(narrow).toContain("display: none");
  });

  it("never lets the icon shrink inside the action", () => {
    expect(rule(".th-settings-item > svg")).toContain("flex: none");
  });
});
