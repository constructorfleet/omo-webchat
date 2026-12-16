import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectTerminal } from "./terminalWs";

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  binaryType = "blob";
  readonly sent: (string | Uint8Array)[] = [];
  closed = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }

  serverOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }

  serverClose(code: number, reason: string): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

function handlers() {
  return { onOpen: vi.fn(), onData: vi.fn(), onClose: vi.fn() };
}

describe("connectTerminal", () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens a same-origin socket carrying the initial size and reads binary frames", () => {
    const events = handlers();
    connectTerminal("/api/me/terminal", 120, 40, events);
    const socket = FakeWebSocket.instances[0]!;
    const url = new URL(socket.url);
    expect(url.protocol).toBe("ws:");
    expect(url.host).toBe(window.location.host);
    expect(url.pathname).toBe("/api/me/terminal");
    expect(url.searchParams.get("cols")).toBe("120");
    expect(url.searchParams.get("rows")).toBe("40");
    expect(socket.binaryType).toBe("arraybuffer");

    socket.serverOpen();
    socket.onmessage?.({ data: new Uint8Array([104, 105]).buffer } as MessageEvent);
    socket.onmessage?.({ data: "ignored text" } as MessageEvent);
    expect(events.onOpen).toHaveBeenCalledOnce();
    expect(events.onData).toHaveBeenCalledOnce();
    expect(Array.from(events.onData.mock.calls[0]![0] as Uint8Array)).toEqual([104, 105]);
  });

  it("sends input as UTF-8 bytes and resizes as a text control, only while open", () => {
    const conn = connectTerminal("/api/me/terminal", 80, 24, handlers());
    const socket = FakeWebSocket.instances[0]!;
    conn.send("dropped");
    conn.resize(90, 30);
    expect(socket.sent).toEqual([]);

    socket.serverOpen();
    conn.send("é\r");
    conn.resize(100, 50);
    expect(Array.from(socket.sent[0] as Uint8Array)).toEqual([0xc3, 0xa9, 0x0d]);
    expect(JSON.parse(socket.sent[1] as string)).toEqual({ type: "resize", cols: 100, rows: 50 });
  });

  it("reports the server's close once and stays quiet after a local close", () => {
    const events = handlers();
    connectTerminal("/api/me/terminal", 80, 24, events);
    const socket = FakeWebSocket.instances[0]!;
    socket.serverClose(1000, "shell exited");
    socket.serverClose(1000, "shell exited");
    expect(events.onClose).toHaveBeenCalledOnce();
    expect(events.onClose).toHaveBeenCalledWith(1000, "shell exited");

    const local = handlers();
    const conn = connectTerminal("/api/me/terminal", 80, 24, local);
    const second = FakeWebSocket.instances[1]!;
    conn.close();
    expect(second.closed).toBe(true);
    expect(second.onclose).toBeNull();
    expect(local.onClose).not.toHaveBeenCalled();
  });
});
