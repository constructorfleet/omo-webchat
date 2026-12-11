/** Settings > Tooling native MCP/LSP configuration QA (issue #82 frontend).
 *
 * Drives the production build with stubbed /api routes in real Chromium at
 * 1280x800 (member + admin) and 390x844 (admin, mobile drawer path).
 *
 * Setup:
 *   cd frontend && npm run build && npx vite preview --port 4173 &
 *   node test/qa/native-config-ui.mjs
 *
 * Env: QA_PLAYWRIGHT (path to a playwright/playwright-core module root;
 * defaults to this station's global install), NATIVE_QA_URL
 * (default http://localhost:4173), NATIVE_QA_EVIDENCE (default
 * /tmp/native-qa-evidence).
 *
 * Verified 2026-12-11: 3 flows, 11 screenshots, no assertion failures.
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const require = createRequire(`${process.env.QA_PLAYWRIGHT ?? "/usr/local/lib/node_modules/playwright"}/`);
const { chromium } = require("playwright");

const BASE_URL = process.env.NATIVE_QA_URL ?? "http://localhost:4173";
const EVIDENCE = process.env.NATIVE_QA_EVIDENCE ?? "/tmp/native-qa-evidence";
mkdirSync(EVIDENCE, { recursive: true });

const WORKSPACES = [
  { id: "ws-1", name: "Owned project", path: "/proj/owned", role: "owner", chats: [] },
  { id: "ws-2", name: "Editable project", path: "/proj/editable", role: "editor", chats: [] },
  { id: "ws-3", name: "Followed project", path: "/proj/followed", role: "follower", chats: [] },
];

const DOCS = new Map([
  ["/api/me/native-config/mcp", { path: "/home/qa/.omo/agent/mcp.json", exists: true, content: '{"mcpServers":{"fetch":{"type":"stdio","command":"mcp-fetch"}}}' }],
  ["/api/me/native-config/lsp", { path: "/home/qa/.omo/agent/lsp.json", exists: false, content: "" }],
  ["/api/workspaces/ws-1/native-config/mcp", { path: "/proj/owned/.omo/agent/mcp.json", exists: false, content: "" }],
  ["/api/workspaces/ws-1/native-config/lsp", { path: "/proj/owned/.omo/agent/lsp.json", exists: false, content: "" }],
  ["/api/admin/native-config/mcp", { path: "/srv/omo-home/.omo/agent/mcp.json", exists: true, content: '{"mcpServers":{"shared":{"type":"stdio","command":"mcp-shared"}}}' }],
  ["/api/admin/native-config/lsp", { path: "/srv/omo-home/.omo/agent/lsp.json", exists: true, content: '{"lsp":{"ts":{"command":["ts-ls"]}}}' }],
]);

function jsonResponse(route, body, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function stubApi(context, { admin }) {
  await context.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    if (path === "/api/auth/check") {
      return jsonResponse(route, { status: "ok", userId: admin ? "admin-1" : "qa-1", displayName: admin ? "QA Admin" : "QA Member", admin, mode: "multi-user" });
    }
    if (path === "/api/auth/methods") return jsonResponse(route, { oidc: false, password: true });
    if (path === "/api/sessions/live") return jsonResponse(route, { sessions: [] });
    if (path === "/api/workspaces") return jsonResponse(route, WORKSPACES);
    if (path === "/api/me/tools") return jsonResponse(route, { tools: [] });
    const doc = DOCS.get(path);
    if (doc !== undefined && method === "GET") return jsonResponse(route, doc);
    if (doc !== undefined && method === "PUT") {
      const body = route.request().postDataJSON();
      // Project LSP entries may not define command or env; mirror the server check.
      if (path === "/api/workspaces/ws-1/native-config/lsp" && /"(command|env)"\s*:/.test(body.content)) {
        return jsonResponse(route, { error: "invalid_config", code: "invalid_config" }, 400);
      }
      const saved = { ...doc, exists: true, content: body.content };
      DOCS.set(path, saved);
      return jsonResponse(route, saved);
    }
    return jsonResponse(route, { error: "not stubbed" }, 404);
  });
}

async function openSettings(page, mobile) {
  if (mobile) {
    await page.getByRole("button", { name: "Open sidebar" }).click();
  }
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.locator("#th-settings-dialog");
  await dialog.waitFor();
  return dialog;
}

async function assertNativeContained(page, native, tag) {
  const geometry = await page.evaluate(() => {
    const selected = document.querySelector('.th-native-tabs [aria-selected="true"]');
    const selectedBox = selected?.getBoundingClientRect();
    return {
      pageWidth: document.documentElement.scrollWidth,
      innerWidth,
      selectedLeft: selectedBox?.left ?? -1,
      selectedRight: selectedBox?.right ?? Number.POSITIVE_INFINITY,
    };
  });
  if (geometry.pageWidth > geometry.innerWidth + 1
    || geometry.selectedLeft < -1
    || geometry.selectedRight > geometry.innerWidth + 1) {
    throw new Error(`[${tag}] native controls escape the viewport: ${JSON.stringify(geometry)}`);
  }
  await native.locator('[role="tab"][aria-selected="true"]').waitFor();
}

async function runFlow(browser, viewport, tag, { admin }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await stubApi(context, { admin });
  await page.goto(BASE_URL);

  // Open Settings from the sidebar gear (behind the mobile drawer on phones).
  const dialog = await openSettings(page, viewport.width < 768);
  // Navigate to Tooling in the rail (horizontal tab strip on mobile).
  await page.locator("#th-settings-tab-tooling").click();
  await dialog.locator(".th-native-config").waitFor();
  await assertNativeContained(page, dialog.locator(".th-native-config"), tag);
  await page.screenshot({ path: `${EVIDENCE}/${tag}-tooling.png` });

  const native = dialog.locator(".th-native-config");
  // Personal MCP: path + merge hint are visible.
  console.log(`[${tag}] personal mcp path:`, await native.locator(".th-native-doc code").first().textContent());

  // Scope tabs reflect role: follower project hidden, global admin-only.
  const tabLabels = await native.locator('[role="tab"]').allTextContents();
  console.log(`[${tag}] scope tabs:`, tabLabels.map((s) => s.trim()).join(" | "));
  if (tabLabels.some((s) => s.includes("Followed"))) throw new Error("follower project must not be offered");
  if (tabLabels.some((s) => s.includes("Global")) !== admin) throw new Error("global tab must match admin state");

  // Kind switch to Language servers; missing personal lsp seeds the template + creation note.
  await native.getByRole("radio", { name: "Language servers" }).click();
  await native.getByText("/home/qa/.omo/agent/lsp.json").waitFor();
  await native.locator(".th-native-doc .monaco-editor").first().waitFor();
  console.log(`[${tag}] missing-file note:`, await native.locator(".th-native-doc [role=note]").first().textContent().catch(() => null));

  // Project scope: project-local file; try a rejected project LSP command.
  await native.getByRole("tab", { name: /Owned project/ }).click();
  await native.getByText("/proj/owned/.omo/agent/lsp.json").waitFor();
  await assertNativeContained(page, native, tag);
  const editor = native.locator(".th-native-doc .monaco-editor").first();
  await editor.waitFor();
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type('{"lsp":{"pyright":{"command":["pyright-langserver"]}}}', { delay: 5 });
  await native.getByRole("button", { name: "Save" }).click();
  await native.locator(".th-native-doc .th-alert--error").waitFor();
  console.log(`[${tag}] project LSP rejection visible:`,
    (await native.locator(".th-native-doc .th-alert--error").textContent()).slice(0, 60));
  await page.screenshot({ path: `${EVIDENCE}/${tag}-project-lsp-rejected.png` });

  if (admin) {
    // Global defaults: admin-only route.
    await native.getByRole("tab", { name: /Global/ }).click();
    await native.getByRole("radio", { name: "MCP servers" }).click();
    await native.getByText("/srv/omo-home/.omo/agent/mcp.json").waitFor();
    await assertNativeContained(page, native, tag);
    console.log(`[${tag}] global mcp path:`, await native.locator(".th-native-doc code").first().textContent());
    await page.screenshot({ path: `${EVIDENCE}/${tag}-global-mcp.png` });
  }

  // Dirty guard: switching rail sections with a dirty draft must open the
  // discard confirmation (Escape is intentionally swallowed inside the
  // editor's own key surface, so the rail tab is the honest trigger).
  await native.getByRole("tab", { name: /Personal/ }).click();
  await native.getByText(admin
    ? "/home/qa/.omo/agent/mcp.json"
    : "/home/qa/.omo/agent/lsp.json").waitFor();
  await assertNativeContained(page, native, tag);
  const personalEditor = native.locator(".th-native-doc .monaco-editor").first();
  await personalEditor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type('{"mcpServers":{"mine":{"command":"runner"}}}', { delay: 5 });
  await page.locator("#th-settings-tab-theming").click();
  const confirm = page.locator(".th-confirm-actions");
  await confirm.waitFor();
  await page.waitForFunction(() => {
    const actions = document.querySelector(".th-confirm-actions");
    const overlay = actions?.closest(".th-modal-overlay");
    return overlay !== null && Number.parseFloat(getComputedStyle(overlay).opacity) >= 0.99;
  });
  await page.screenshot({ path: `${EVIDENCE}/${tag}-dirty-discard.png` });
  await confirm.locator("button").last().click(); // discard and move on

  await context.close();
}

const browser = await chromium.launch();
try {
  await runFlow(browser, { width: 1280, height: 800 }, "desktop-1280x800", { admin: false });
  await runFlow(browser, { width: 1280, height: 800 }, "desktop-admin-1280x800", { admin: true });
  await runFlow(browser, { width: 390, height: 844 }, "mobile-390x844", { admin: true });
  console.log("ISSUE82_QA_OK", EVIDENCE);
} finally {
  await browser.close();
}
