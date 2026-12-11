import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseChatServerFrame, type ChatConnector, type ChatServerFrame } from "../../lib/chatWs";
import { useChatSession } from "./useChatSession";

const session = { id: "process-chat", wsId: "process-workspace", name: "Processes", cwd: "/fixture", provider: "omo" } as const;

function processFrame(data: unknown): ChatServerFrame {
  const frame = parseChatServerFrame({ type: "extensionEvent", sessionId: session.id, name: "omo-webchat.processes", data });
  if (frame === null) throw new Error("extension frame did not parse");
  return frame;
}

describe("chat process push", () => {
  let root: Root;
  let container: HTMLDivElement;
  let current: ReturnType<typeof useChatSession>;
  let deliver: (frame: ChatServerFrame) => void;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    const connect: ChatConnector = (handlers) => {
      deliver = handlers.onFrame;
      handlers.onOpen?.();
      return { send: () => true, close: () => undefined };
    };
    function Probe() { current = useChatSession(session, connect); return null; }
    act(() => root.render(<Probe />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  it("keeps the latest pushed process tree and ignores a malformed one", () => {
    const tree = { at: 10, owners: [{ sessionId: "root", depth: 0, processes: [{ id: "bash_1", kind: "shell", status: "running", command: "npm run dev" }] }] };
    act(() => deliver(processFrame(tree)));
    expect(current.processes?.owners[0]?.processes.map((process) => process.id)).toEqual(["bash_1"]);

    act(() => deliver(processFrame({ owners: "broken" })));
    expect(current.processes?.at).toBe(10);
    expect(current.activities.tasks.size).toBe(0);
  });
});
