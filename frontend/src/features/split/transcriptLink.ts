import { createContext, useContext, useEffect, useState } from "react";

export interface TranscriptThread {
  readonly wsId: string;
  readonly chatId: string;
  readonly taskId?: string | undefined;
}

export interface TranscriptLinkTarget {
  readonly thread?: TranscriptThread | undefined;
  readonly turnId?: string | undefined;
}

/** The thread a transcript renders; absent where its links could not resolve. */
export const TranscriptThreadContext = createContext<TranscriptThread | null>(null);

export function useTranscriptThread(): TranscriptThread | null {
  return useContext(TranscriptThreadContext);
}

export function transcriptLinkHash(thread: TranscriptThread, turnId?: string): string {
  const params = new URLSearchParams({ ws: thread.wsId, chat: thread.chatId });
  if (thread.taskId !== undefined) params.set("task", thread.taskId);
  if (turnId !== undefined) params.set("turn", turnId);
  return `#${params.toString()}`;
}

export function transcriptLinkUrl(thread: TranscriptThread, turnId?: string): string {
  return new URL(transcriptLinkHash(thread, turnId), window.location.href).href;
}

const LEGACY_TURN_PREFIX = "#turn-";

export function parseTranscriptLink(hash: string): TranscriptLinkTarget | null {
  // Links copied before threads were addressable name only the turn.
  if (hash.startsWith(LEGACY_TURN_PREFIX)) {
    const turnId = decodeURIComponent(hash.slice(LEGACY_TURN_PREFIX.length));
    return turnId.length > 0 ? { turnId } : null;
  }
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const wsId = params.get("ws");
  const chatId = params.get("chat");
  const turnId = params.get("turn") ?? undefined;
  if (wsId === null || chatId === null || wsId.length === 0 || chatId.length === 0) return null;
  const taskId = params.get("task") ?? undefined;
  return { thread: { wsId, chatId, ...(taskId === undefined ? {} : { taskId }) }, ...(turnId === undefined ? {} : { turnId }) };
}

export function sameThread(a: TranscriptThread, b: TranscriptThread): boolean {
  return a.wsId === b.wsId && a.chatId === b.chatId && (a.taskId ?? null) === (b.taskId ?? null);
}

export function useTranscriptLinkTarget(): TranscriptLinkTarget | null {
  const [target, setTarget] = useState(() => parseTranscriptLink(window.location.hash));
  useEffect(() => {
    const update = (): void => setTarget(parseTranscriptLink(window.location.hash));
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return target;
}
