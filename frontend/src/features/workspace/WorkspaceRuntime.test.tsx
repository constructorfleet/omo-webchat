import { afterEach, describe, expect, it, vi } from "vitest";
import { createTerminal } from "../terminal/terminal";

describe("workspace runtime chat mode requests", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends isolated explicitly when creating a private chat by default", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ id: "chat", name: "Chat", provider: "omo" }));
    vi.stubGlobal("fetch", fetchMock);

    await createTerminal("workspace", "", "omo");

    const [path, init] = fetchMock.mock.calls[0] ?? [];
    expect(path).toBe("/api/workspaces/workspace/chats");
    expect(JSON.parse(String(init?.body))).toEqual({ name: "", provider: "omo", mode: "isolated" });
  });

  it("sends shared only when explicitly selected", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => Response.json({ id: "chat", name: "Chat", provider: "omo" }));
    vi.stubGlobal("fetch", fetchMock);

    await createTerminal("workspace", "", "omo", "shared");

    const init = fetchMock.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toEqual({ name: "", provider: "omo", mode: "shared" });
  });
});
