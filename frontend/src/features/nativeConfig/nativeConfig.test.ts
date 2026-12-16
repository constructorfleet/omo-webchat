import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../lib/api";
import {
  NATIVE_CONFIG_TEMPLATE,
  nativeConfigErrorKey,
  nativeConfigFileName,
  nativeConfigPath,
  readNativeConfig,
  writeNativeConfig,
} from "./nativeConfig";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("nativeConfig", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("routes each scope and kind to its committed API family", () => {
    expect(nativeConfigPath({ kind: "personal" }, "mcp")).toBe("/api/me/native-config/mcp");
    expect(nativeConfigPath({ kind: "personal" }, "lsp")).toBe("/api/me/native-config/lsp");
    expect(nativeConfigPath({ kind: "project", wsId: "ws 1" }, "mcp"))
      .toBe("/api/workspaces/ws%201/native-config/mcp");
    expect(nativeConfigPath({ kind: "project", wsId: "ws-1" }, "lsp"))
      .toBe("/api/workspaces/ws-1/native-config/lsp");
    expect(nativeConfigPath({ kind: "global" }, "mcp")).toBe("/api/admin/native-config/mcp");
    expect(nativeConfigPath({ kind: "global" }, "lsp")).toBe("/api/admin/native-config/lsp");
  });

  it("reads a typed config through the personal route and rejects malformed bodies", async () => {
    let requested: string | undefined;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      requested = String(input);
      return jsonResponse({ path: "/home/u/.omo/agent/mcp.json", exists: true, content: "{\"mcpServers\":{}}" });
    }));
    const config = await readNativeConfig({ kind: "personal" }, "mcp");
    expect(requested).toBe("/api/me/native-config/mcp");
    expect(config).toEqual({ path: "/home/u/.omo/agent/mcp.json", exists: true, content: "{\"mcpServers\":{}}" });

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ path: "/x", exists: "yes", content: "" })));
    await expect(readNativeConfig({ kind: "personal" }, "lsp")).rejects.toThrow(TypeError);

    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(["nope"])));
    await expect(readNativeConfig({ kind: "global" }, "lsp")).rejects.toThrow(TypeError);
  });

  it("writes exactly one content field with PUT", async () => {
    let observed: RequestInit | undefined;
    let requested: string | undefined;
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requested = String(input);
      observed = init;
      return jsonResponse({ path: "/p/.omo/lsp-client.json", exists: true, content: "{\"lsp\":{}}" });
    }));
    const saved = await writeNativeConfig({ kind: "project", wsId: "ws-1" }, "lsp", "{\"lsp\":{}}");
    expect(requested).toBe("/api/workspaces/ws-1/native-config/lsp");
    expect(observed?.method).toBe("PUT");
    expect(JSON.parse(String(observed?.body))).toEqual({ content: "{\"lsp\":{}}" });
    expect(saved.exists).toBe(true);
  });

  it("maps server error codes and statuses to user-facing message keys", () => {
    expect(nativeConfigErrorKey(new ApiError(400, "invalid", { code: "invalid_config" })))
      .toBe("nativeConfig.error.invalid");
    expect(nativeConfigErrorKey(new ApiError(413, "large", { code: "config_too_large" })))
      .toBe("nativeConfig.error.tooLarge");
    expect(nativeConfigErrorKey(new ApiError(413, ""))).toBe("nativeConfig.error.tooLarge");
    expect(nativeConfigErrorKey(new ApiError(409, "symlink", { code: "config_not_a_file" })))
      .toBe("nativeConfig.error.notAFile");
    expect(nativeConfigErrorKey(new ApiError(403, "forbidden"))).toBe("nativeConfig.error.forbidden");
    expect(nativeConfigErrorKey(new ApiError(500, "boom"))).toBe("nativeConfig.error.generic");
    expect(nativeConfigErrorKey(new TypeError("offline"))).toBe("nativeConfig.error.generic");
  });

  it("names files and offers valid JSON templates for missing documents", () => {
    expect(nativeConfigFileName("mcp")).toBe(".omo/agent/mcp.json");
    expect(nativeConfigFileName("lsp")).toBe(".omo/lsp-client.json");
    for (const template of Object.values(NATIVE_CONFIG_TEMPLATE)) {
      expect(() => JSON.parse(template)).not.toThrow();
    }
  });
});
