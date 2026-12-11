import { useCallback, useEffect, useRef, useState } from "react";
import { fetchTaskTranscript } from "../../lib/api";
import { TERMINAL_TASK_STATUSES } from "./activityShelfModel";
import type { OlderHistoryViewState } from "./ChatTranscript";
import { parseSubagentTranscript } from "./subagentTranscriptParse";
import type { SubagentLineageItem, SubagentTask } from "./subagentTranscriptParse";

export const SUBAGENT_POLL_MS = 1_500;

export type SubagentLoad = "loading" | "ready" | "gone" | "error";

export interface SubagentTranscriptView {
  readonly load: SubagentLoad;
  readonly task: SubagentTask | null;
  readonly lineage: readonly SubagentLineageItem[];
  readonly entries: readonly unknown[];
  /** Bumps when a tail replaces the transcript, so the view re-anchors. */
  readonly restoreVersion: number;
  readonly older: { readonly state: OlderHistoryViewState; readonly loadOlder: () => void };
  readonly retry: () => void;
}

interface Loaded {
  readonly load: SubagentLoad;
  readonly task: SubagentTask | null;
  readonly lineage: readonly SubagentLineageItem[];
  readonly entries: readonly unknown[];
  readonly historyComplete: boolean;
  readonly restoreVersion: number;
  readonly olderState: "idle" | "loading" | "error";
}

const INITIAL: Loaded = {
  load: "loading", task: null, lineage: [], entries: [], historyComplete: false, restoreVersion: 0, olderState: "idle",
};

function entryId(entry: unknown): string | undefined {
  return typeof entry === "object" && entry !== null && "id" in entry && typeof entry.id === "string" ? entry.id : undefined;
}

/**
 * Reads one subagent transcript and keeps it live: a tail first, then deltas
 * after the loaded range every SUBAGENT_POLL_MS while the task runs. Polling
 * stops once the task is terminal and a read brings nothing new.
 */
export function useSubagentTranscript(wsId: string, chatId: string, taskId: string): SubagentTranscriptView {
  const [state, setState] = useState<Loaded>(INITIAL);
  const [attempt, setAttempt] = useState(0);
  // The poll loop and older-page loads share the loaded range through refs,
  // so neither reads a stale closure; generation fences an older page that
  // resolves after a tail replaced the range it was fetched against.
  const entriesRef = useRef<readonly unknown[]>([]);
  const completeRef = useRef(false);
  const sessionRef = useRef("");
  const generationRef = useRef(0);
  const olderAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loaded = false;
    entriesRef.current = [];
    completeRef.current = false;
    sessionRef.current = "";
    generationRef.current += 1;
    setState(INITIAL);

    const poll = async (): Promise<void> => {
      const entries = entriesRef.current;
      const first = entryId(entries[0]);
      const last = entryId(entries[entries.length - 1]);
      const result = await fetchTaskTranscript(wsId, chatId, taskId,
        first !== undefined && last !== undefined ? { first, last, complete: completeRef.current } : {}, controller.signal);
      if (controller.signal.aborted) return;
      if (result.kind === "gone") {
        setState(current => ({ ...current, load: "gone" }));
        return;
      }
      const page = result.kind === "page" ? parseSubagentTranscript(result.body) : null;
      if (page === null) {
        // A failure keeps a loaded transcript live; a failed first read
        // surfaces with a retry unless the server only asked to wait.
        if (!loaded && result.kind !== "busy") {
          setState(current => ({ ...current, load: "error" }));
          return;
        }
        timer = setTimeout(() => void poll(), SUBAGENT_POLL_MS);
        return;
      }
      loaded = true;
      const replaced = page.mode !== "delta" || page.sessionId !== sessionRef.current;
      if (replaced) {
        generationRef.current += 1;
        entriesRef.current = page.entries;
        completeRef.current = page.historyComplete;
        sessionRef.current = page.sessionId;
      } else if (page.entries.length > 0) {
        entriesRef.current = [...entriesRef.current, ...page.entries];
      }
      setState(current => ({
        ...current,
        load: "ready",
        task: page.task,
        lineage: page.lineage,
        entries: entriesRef.current,
        historyComplete: completeRef.current,
        restoreVersion: replaced ? current.restoreVersion + 1 : current.restoreVersion,
        olderState: replaced ? "idle" : current.olderState,
      }));
      const settled = TERMINAL_TASK_STATUSES.has(page.task.status) && (replaced || page.entries.length === 0);
      if (!settled) timer = setTimeout(() => void poll(), SUBAGENT_POLL_MS);
    };
    void poll();
    return () => {
      controller.abort();
      olderAbortRef.current?.abort();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [wsId, chatId, taskId, attempt]);

  const loadOlder = useCallback(() => {
    const before = entryId(entriesRef.current[0]);
    if (before === undefined || completeRef.current || olderAbortRef.current !== null) return;
    const controller = new AbortController();
    olderAbortRef.current = controller;
    const generation = generationRef.current;
    setState(current => ({ ...current, olderState: "loading" }));
    void fetchTaskTranscript(wsId, chatId, taskId, { before }, controller.signal).then(result => {
      if (olderAbortRef.current === controller) olderAbortRef.current = null;
      if (controller.signal.aborted || generation !== generationRef.current) return;
      const page = result.kind === "page" ? parseSubagentTranscript(result.body) : null;
      if (page === null || page.mode !== "before") {
        setState(current => ({ ...current, olderState: "error" }));
        return;
      }
      entriesRef.current = [...page.entries, ...entriesRef.current];
      completeRef.current = page.historyComplete;
      setState(current => ({
        ...current, entries: entriesRef.current, historyComplete: completeRef.current, olderState: "idle",
      }));
    });
  }, [wsId, chatId, taskId]);

  const retry = useCallback(() => setAttempt(value => value + 1), []);
  return {
    load: state.load,
    task: state.task,
    lineage: state.lineage,
    entries: state.entries,
    restoreVersion: state.restoreVersion,
    older: { state: state.historyComplete ? "complete" : state.olderState, loadOlder },
    retry,
  };
}
