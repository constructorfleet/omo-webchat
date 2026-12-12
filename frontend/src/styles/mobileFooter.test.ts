import { readFileSync } from "node:fs";

import { describe, expect, test } from "vitest";

const sidebarCss = readFileSync("src/styles/sidebar.css", "utf8");
const footerCss = readFileSync("src/styles/sidebar-footer.css", "utf8");
const settingsCss = readFileSync("src/styles/settings-dialog.css", "utf8");

// The base shell rule is the only `.th-sidebar {` at column zero; the drawer
// rule inside the media query is indented, so this anchor cannot match it.
const baseSidebarBody = sidebarCss.match(/^\.th-sidebar \{([^}]*)\}/m)?.[1] ?? "";
const footerBody = sidebarCss.match(/^\.th-sidebar-footer \{([^}]*)\}/m)?.[1] ?? "";

describe("mobile sidebar footer bounds", () => {
  test("carves the bottom safe inset out of the sidebar shell at every width", () => {
    // Landscape phones exceed the 768px drawer breakpoint, so the in-flow
    // desktop column is the shell rendering there and #root intentionally
    // keeps a 0 bottom inset (the input bar owns it). Without a base inset
    // its settings/logout controls sit inside the home-indicator gesture
    // zone. env() resolves to 0 wherever no inset exists, so desktop
    // rendering is unchanged.
    expect(baseSidebarBody).toContain("padding-bottom: env(safe-area-inset-bottom)");
  });

  test("drops the bottom safe inset while the software keyboard is open", () => {
    // The keyboard covers the home-indicator zone, so retaining the inset
    // floats the footer above an unnecessary reserve (mirrors the #root
    // keyboard contract in global.css).
    expect(sidebarCss).toMatch(
      /html\[data-th-keyboard-open\] \.th-sidebar \{[^}]*padding-bottom:\s*0;/,
    );
  });

  test("keeps the drawer's top safe inset inside the mobile media block", () => {
    // The fixed drawer is not protected by #root's own safe-area padding, so
    // it must keep carving the top inset for itself.
    const mobileBlock = sidebarCss.match(/@media \(max-width: 768px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    const drawer = mobileBlock.match(/\.th-sidebar \{([^}]*)\}/)?.[1] ?? "";
    expect(drawer).toContain("padding-top: env(safe-area-inset-top)");
  });

  test("uses visual height and resets the root-contained standalone sidebar origin once", () => {
    expect(baseSidebarBody).toContain("height: calc(var(--th-vh-unit, 1vh) * 100 - env(safe-area-inset-top))");
    const standaloneBody = sidebarCss.match(
      /^html\[data-th-standalone\] \.th-sidebar \{([^}]*)\}/m,
    )?.[1] ?? "";
    expect(standaloneBody).toContain("top: 0");
    expect(standaloneBody).toContain("left: 0");
    const mobileBlock = sidebarCss.match(/@media \(max-width: 768px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(mobileBlock).toContain("height: calc(var(--th-vh-unit, 1vh) * 100)");
    expect(baseSidebarBody).not.toContain("100lvh");
    expect(standaloneBody).not.toMatch(/\bheight\s*:/);
  });

  test("keeps top and inline spacing but removes extra bottom reserve at every width", () => {
    expect(footerBody).toMatch(/padding:\s*var\(--th-space-2\)\s+var\(--th-space-3\)\s+0\s*;/);
    expect(footerCss).toMatch(/\.th-sidebar-footer-spacer \{\s*flex:\s*1;\s*\}/);
  });

  test("does not reintroduce bottom padding in the mobile drawer", () => {
    const mobileBlock = sidebarCss.match(/@media \(max-width: 768px\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(mobileBlock).not.toMatch(/\.th-sidebar-footer\s*\{/);
  });

  test("bounds the desktop settings dialog to the visual viewport", () => {
    const panelBody = settingsCss.match(/^\.th-modal#th-settings-dialog \{([^}]*)\}/m)?.[1] ?? "";
    expect(panelBody).toContain(
      "height: min(760px, calc(var(--th-vh-unit, 1dvh) * 100 - var(--th-space-6) - var(--th-space-6)))",
    );
    expect(panelBody).toContain("overflow: hidden");
  });

  test("uses a full-height safe-area-aware settings surface on mobile", () => {
    const mobile = settingsCss.match(/@media \(max-width: 768px\) \{([\s\S]*)\}\s*$/)?.[1] ?? "";
    const panel = mobile.match(/\.th-modal#th-settings-dialog \{([^}]*)\}/)?.[1] ?? "";
    expect(panel).toContain("height: calc(var(--th-vh-unit, 1dvh) * 100)");
    expect(panel).toContain("max-height: none");
    const rail = mobile.match(/\.th-settings-rail \{([^}]*)\}/)?.[1] ?? "";
    expect(rail).toContain("padding-top: env(safe-area-inset-top)");
  });
});
