import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { I18nContext } from "../../i18n";
import { parseChatServerFrame, type ChatClientFrame, type ChatConnector, type ChatServerFrame } from "../../lib/chatWs";
import type { ChatSessionRef } from "../workspace/workspace";
import { ChatPane } from "./ChatPane";
import { i18n, renderChatPane } from "./chatPaneTestHarness";

const NANO_AT = (ms: number): string => new Date(ms).toISOString();

function wireNoticeFrame(seq: number, at: number): Record<string, unknown> {
  return {
    type: "notice",
    sessionId: "chat-1",
    kind: "auto_retry_start",
    payload: { message: `n${seq}` },
    at: NANO_AT(at),
  };
}

function deliverWire(deliver: (frame: ChatServerFrame) => void, wire: Record<string, unknown>): void {
  const parsed = parseChatServerFrame(wire);
  if (parsed) deliver(parsed);
}

const entry = (id: string, ts: number): Record<string, unknown> => ({
  type: "message",
  id,
  message: { role: "user", content: id, timestamp: ts },
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

it("refetches the evicted prefix on upward scroll without IntersectionObserver", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  // Drive native scroll events directly; jsdom's microtask rAF cannot
  // settle virtual-core's animated scroll against a synthetic scrollHeight.
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.includes("/history?")) return new Response("{}");
    urls.push(url);
    return new Response(JSON.stringify({
      sessionId: "durable", entries: [entry("root", 1)], historyComplete: true,
    }));
  });
  const { deliver } = renderChatPane(root);
  act(() => {
    deliver({ type: "entries", sessionId: "chat-1", historySessionId: "durable",
      entries: [entry("root", 1), ...Array.from({ length: 300 }, (_, i) => entry(`row-${i}`, i + 2))],
      historyComplete: true, final: true });
  });
  const body = container.querySelector<HTMLDivElement>(".th-chat-body")!;
  Object.defineProperties(body, {
    scrollHeight: { configurable: true, value: 20000 },
    clientHeight: { configurable: true, value: 400 },
  });
  expect(container.querySelector(".th-chat-history-sentinel")).not.toBeNull();
  expect(container.querySelectorAll(".th-chat-row").length).toBeLessThan(300);
  expect(urls).toHaveLength(0);
  const scroll = async (top: number) => act(async () => {
    body.dispatchEvent(new WheelEvent("wheel", { deltaY: top - body.scrollTop }));
    body.scrollTop = top;
    body.dispatchEvent(new Event("scroll"));
  });
  await scroll(10);
  expect(urls).toHaveLength(1);
  expect(urls[0]).toContain("before=row-0&limit=100");
  expect(container.querySelector(".th-chat-history-sentinel")).toBeNull();
  await scroll(19600);
  expect(container.querySelector(".th-chat-history-sentinel")).not.toBeNull();
  await scroll(10);
  expect(urls).toEqual([urls[0], urls[0]]);
});

it("hides notices stamped before the first loaded message until their range is loaded", () => {
  const { deliver } = renderChatPane(root);

  act(() => {
    deliver({
      type: "entries",
      sessionId: "chat-1",
      historySessionId: "durable",
      entries: [entry("tail", 3000)],
      historyComplete: false,
      final: true,
    } as unknown as ChatServerFrame);
    deliverWire(deliver, wireNoticeFrame(1, 1000));
    deliverWire(deliver, wireNoticeFrame(2, 3500));
  });

  expect(container.textContent).toContain("n2");
  expect(container.textContent).not.toContain("n1");

  act(() => {
    deliver({
      type: "entries",
      sessionId: "chat-1",
      segment: "head",
      historySessionId: "durable",
      entries: [entry("root", 500)],
      historyComplete: true,
      final: true,
    } as unknown as ChatServerFrame);
  });

  expect(container.textContent).toContain("n1");
  expect(container.querySelectorAll(".th-chat-history .th-chat-row")).toHaveLength(4);
});

it("hides an older notice when the incomplete tail starts with a standalone tool result", () => {
  const { deliver } = renderChatPane(root);
  act(() => {
    deliver({
      type: "entries",
      sessionId: "chat-1",
      historySessionId: "durable",
      entries: [{
        type: "message",
        id: "result",
        message: { role: "toolResult", toolCallId: "orphan", toolName: "read", content: "output", timestamp: 3000 },
      }],
      historyComplete: false,
      final: true,
    } as unknown as ChatServerFrame);
    deliverWire(deliver, wireNoticeFrame(1, 1000));
  });
  expect(container.textContent).toContain("read");
  expect(container.textContent).not.toContain("n1");

  act(() => {
    deliver({
      type: "entries",
      sessionId: "chat-1",
      segment: "head",
      historySessionId: "durable",
      entries: [entry("root", 500)],
      historyComplete: true,
      final: true,
    } as unknown as ChatServerFrame);
  });
  expect(container.textContent).toContain("n1");
});

it("ignores a leading display timestamp fallback when bounding notices", () => {
  const { deliver } = renderChatPane(root);
  act(() => {
    deliver({
      type: "entries",
      sessionId: "chat-1",
      historySessionId: "durable",
      entries: [
        { type: "message", id: "unknown", message: { role: "user", content: "undated" } },
        entry("dated", 3000),
      ],
      historyComplete: false,
      final: true,
    } as unknown as ChatServerFrame);
    deliverWire(deliver, wireNoticeFrame(1, 1000));
    deliverWire(deliver, wireNoticeFrame(2, 3500));
  });
  expect(container.textContent).not.toContain("n1");
  expect(container.textContent).toContain("n2");
});

it("renders every notice once the history root is known, even before the oldest range loads", () => {
  const { deliver } = renderChatPane(root);

  act(() => {
    deliver({
      type: "entries",
      sessionId: "chat-1",
      historySessionId: "durable",
      entries: [entry("tail", 3000)],
      historyComplete: true,
      final: true,
    } as unknown as ChatServerFrame);
    deliverWire(deliver, wireNoticeFrame(1, 1000));
  });

  expect(container.textContent).toContain("n1");
});

it("renders the failed-empty row at the top with notices below it and a working retry", () => {
  const { deliver, sent } = renderChatPane(root);

  act(() => {
    deliverWire(deliver, wireNoticeFrame(1, 1000));
    deliver({
      type: "error",
      sessionId: "chat-1",
      code: "incomplete_history",
      message: "broken branch",
    });
  });

  const failed = container.querySelector(".th-chat-history-failed");
  expect(failed?.getAttribute("role")).toBe("alert");
  expect(failed?.classList.contains("th-alert--error")).toBe(true);
  expect(failed?.textContent).toContain("chat.historyFailedEmpty");
  expect(container.textContent).toContain("n1");
  const failedTop = failed?.compareDocumentPosition(container.querySelector(".th-chat-history")!)!;
  expect(failedTop & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  const framesBefore = sent.length;
  const retry = failed?.querySelector("button");
  if (!(retry instanceof HTMLButtonElement)) throw new Error("missing retry button");
  act(() => retry.click());
  expect(sent.length).toBeGreaterThan(framesBefore);
  expect(sent.slice(-2).map((frame) => frame.type)).toEqual(["chat.close", "chat.create"]);
});

it("hides the failed-empty row while disconnected", () => {
  let onClose: ((code: number) => void) | undefined;
  let deliver: ((frame: ChatServerFrame) => void) | undefined;
  const sent: ChatClientFrame[] = [];
  const connect: ChatConnector = (next) => {
    onClose = next.onClose;
    deliver = next.onFrame;
    next.onOpen?.();
    return { send: (frame) => { sent.push(frame); return true; }, close: vi.fn() };
  };
  const session: ChatSessionRef = { id: "chat-1", name: "Chat 1", wsId: "workspace-1", cwd: "/work", provider: "omo" };
  act(() => {
    root.render(
      <I18nContext.Provider value={i18n}>
        <ChatPane chatSession={session} focused splitEnabled={false}
          onFocus={() => undefined} onSplit={() => undefined} onClose={() => undefined}
          onOpenSidebar={() => undefined} connect={connect} notify={() => undefined} />
      </I18nContext.Provider>,
    );
  });

  act(() => {
    deliver?.({
      type: "error",
      sessionId: "chat-1",
      code: "incomplete_history",
      message: "broken branch",
    });
  });
  expect(container.querySelector(".th-chat-history-failed")).not.toBeNull();

  act(() => onClose?.(1006));
  expect(container.querySelector(".th-chat-history-failed")).toBeNull();
});
