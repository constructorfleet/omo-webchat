import { qs } from "./api";
import { wsUrl } from "./ws";

export interface TerminalHandlers {
  readonly onOpen: () => void;
  readonly onData: (bytes: Uint8Array) => void;
  readonly onClose: (code: number, reason: string) => void;
}

export interface TerminalConn {
  readonly send: (data: string | Uint8Array) => void;
  readonly resize: (cols: number, rows: number) => void;
  readonly close: () => void;
}

/**
 * One shell session. Binary frames carry raw terminal bytes both ways; the
 * only text frame is a {"type":"resize"} control. It never reconnects: the
 * shell ends with the socket, so a new socket is a new shell.
 */
export function connectTerminal(path: string, cols: number, rows: number, handlers: TerminalHandlers): TerminalConn {
  const socket = new WebSocket(wsUrl(`${path}${qs({ cols: String(cols), rows: String(rows) })}`));
  socket.binaryType = "arraybuffer";
  const encoder = new TextEncoder();
  let closed = false;
  socket.onopen = () => handlers.onOpen();
  socket.onmessage = (event: MessageEvent) => {
    if (event.data instanceof ArrayBuffer) handlers.onData(new Uint8Array(event.data));
  };
  socket.onclose = (event: CloseEvent) => {
    if (closed) return;
    closed = true;
    handlers.onClose(event.code, event.reason);
  };
  const isOpen = (): boolean => socket.readyState === WebSocket.OPEN;
  return {
    send: (data) => {
      if (isOpen()) socket.send(typeof data === "string" ? encoder.encode(data) : data);
    },
    resize: (nextCols, nextRows) => {
      if (isOpen()) socket.send(JSON.stringify({ type: "resize", cols: nextCols, rows: nextRows }));
    },
    close: () => {
      closed = true;
      socket.onopen = socket.onmessage = socket.onclose = null;
      socket.close();
    },
  };
}
