import { afterEach, describe, expect, it, vi } from "vitest";
import { checkAuth } from "../auth/auth";
import { createTerminal, downloadUrl, fsCreateFolder, fsDiff, fsList, fsRead } from "./terminal";

describe("createTerminal", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends one explicit provider and never a model or resume identity", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(
      JSON.stringify({ id: "chat-1", name: "chat", provider: "omo" }),
      { status: 201 },
    ));
    vi.stubGlobal("fetch", fetchMock);

    await createTerminal("ws-1", "", "omo");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe("/api/workspaces/ws-1/chats");
    expect(JSON.parse(String(init?.body))).toEqual({ name: "", provider: "omo", mode: "isolated" });
    expect(String(init?.body)).not.toContain("model");
    expect(String(init?.body)).not.toContain("resumeIdentity");
  });

  it("sends the user's explicit shared mode selection", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(
      JSON.stringify({ id: "chat-shared", name: "Shared chat", provider: "omo", mode: "shared" }),
      { status: 201 },
    ));
    vi.stubGlobal("fetch", fetchMock);

    await createTerminal("ws-1", "", "omo", "shared");

    const [, init] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({ name: "", provider: "omo", mode: "shared" });
  });
});

describe("fsCreateFolder", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("posts the parent path and leaf name to the mkdir endpoint", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(
      JSON.stringify({ path: "/work/new" }),
      { status: 201 },
    ));
    vi.stubGlobal("fetch", fetchMock);

    const created = await fsCreateFolder("/work", "new");

    expect(created).toEqual({ path: "/work/new" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0]!;
    expect(path).toBe("/api/fs/mkdir");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ path: "/work", name: "new" });
  });
});

describe("project filesystem route selection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses the project route for a non-admin after auth check", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/auth/check") {
        return new Response(JSON.stringify({
          status: "ok", userId: "u-editor", displayName: "Editor", admin: false, mode: "sso-dev",
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ path: "/work", parent: null, entries: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await checkAuth();
    await fsList("/work", "ws/1");

    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      "/api/auth/check",
      "/api/workspaces/ws%2F1/fs/list?path=%2Fwork",
    ]);
  });

  it("keeps an admin on the existing global read and download routes", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === "/api/auth/check") {
        return new Response(JSON.stringify({
          status: "ok", userId: "local", displayName: "Local admin", admin: true, mode: "password",
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ content: "file", size: 4 }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await checkAuth();
    await fsRead("/work/note.txt", "ws-1");

    expect(downloadUrl("/work/note.txt", "ws-1")).toBe("/api/fs/download?path=%2Fwork%2Fnote.txt");
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      "/api/auth/check",
      "/api/fs/read?path=%2Fwork%2Fnote.txt",
    ]);
  });
});

describe("chat worktree filesystem route selection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("identifies the selected agent and sends only a relative path", async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(
      JSON.stringify({ path: ".", parent: null, entries: [] }),
      { status: 200 },
    ));
    vi.stubGlobal("fetch", fetchMock);
    const scope = { wsId: "workspace-1", chatId: "chat-7", agentId: "st_42" };

    await fsList(".", scope.wsId, scope);
    await fsDiff(scope);

    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      "/api/workspaces/workspace-1/chats/chat-7/files/list?path=.&agentId=st_42",
      "/api/workspaces/workspace-1/chats/chat-7/files/diff?agentId=st_42",
    ]);
  });
});
