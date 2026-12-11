import { useEffect, useState } from "react";
import { apiJson, qs } from "../../lib/api";
import {
  parseProcessListing,
  parseProcessOutput,
  runningProcessCount,
  type ProcessListing,
  type ProcessOutput,
  type ProcessSnapshot,
} from "./processParse";
import type { DagSource } from "./useCompleteDag";

export type ChatProcessesStatus = "idle" | "loading" | "ready" | "error";

export interface ChatProcesses {
  readonly status: ChatProcessesStatus;
  readonly snapshot: ProcessSnapshot | null;
  readonly live: boolean;
  readonly available: boolean;
  readonly runningCount: number;
  readonly retry: () => void;
  readonly terminate: (sessionId: string, id?: string) => Promise<void>;
  readonly peek: (sessionId: string, id: string) => Promise<ProcessOutput | null>;
}

/**
 * The chat's process tree: the REST listing on connect and reconnect, then the
 * engine's pushed snapshots, whichever the engine stamped later.
 */
export function useChatProcesses(source: DagSource | undefined, pushed: ProcessSnapshot | null): ChatProcesses {
  const base = source === undefined
    ? ""
    : `/api/workspaces/${encodeURIComponent(source.wsId)}/chats/${encodeURIComponent(source.chatId)}/processes`;
  const enabled = Boolean(base) && source?.connected === true;
  const [binding, setBinding] = useState(base);
  const [stalePush, setStalePush] = useState<ProcessSnapshot | null>(null);
  const [listing, setListing] = useState<ProcessListing | null>(null);
  const [status, setStatus] = useState<ChatProcessesStatus>("idle");
  const [epoch, setEpoch] = useState(0);

  if (binding !== base) {
    setBinding(base);
    setStalePush(pushed);
    setListing(null);
    setStatus("idle");
  }

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setStatus("loading");
    void apiJson<unknown>(base, { signal: controller.signal }).then((value) => {
      if (controller.signal.aborted) return;
      const parsed = parseProcessListing(value);
      setListing(parsed);
      setStatus(parsed === null ? "error" : "ready");
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (error instanceof Error) setStatus("error");
      else throw error;
    });
    return () => controller.abort();
  }, [base, enabled, epoch]);

  const fresh = pushed !== null && pushed !== stalePush ? pushed : null;
  const pushedWins = fresh !== null && (listing === null || fresh.at >= listing.at);
  const snapshot = pushedWins ? fresh : listing;
  return {
    status: pushedWins ? "ready" : (enabled ? (status === "idle" ? "loading" : status) : "idle"),
    snapshot,
    live: pushedWins || listing?.live === true,
    available: pushedWins || listing?.available !== false,
    runningCount: runningProcessCount(snapshot),
    retry: () => setEpoch((value) => value + 1),
    terminate: async (sessionId, id) => {
      await apiJson<unknown>(`${base}/terminate`, { method: "POST", body: { sessionId, ...(id === undefined ? {} : { id }) } });
      setEpoch((value) => value + 1);
    },
    peek: async (sessionId, id) => parseProcessOutput(await apiJson<unknown>(`${base}/output${qs({ sessionId, id })}`)),
  };
}
