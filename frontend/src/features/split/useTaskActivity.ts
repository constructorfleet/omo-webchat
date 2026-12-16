import { useEffect, useState } from "react";
import { apiJson } from "../../lib/api";
import { isRecord } from "../../lib/chatWsParseFields";
import { parseTaskRow, parseTaskUpdated } from "./activityParseTask";
import { parseTodoDetails } from "./activityParseTodo";
import type { ActivityTask, TodoPhase } from "./activityTypes";
import { parseProcessSnapshot, type ProcessSnapshot } from "./processParse";
import type { DagSource } from "./useCompleteDag";

export interface TaskActivity {
  readonly task: ActivityTask;
  /** Null when the subagent's transcript records no todo list. */
  readonly todo: readonly TodoPhase[] | null;
  readonly children: readonly ActivityTask[];
  readonly processes: ProcessSnapshot;
}

export type TaskActivityStatus = "idle" | "loading" | "ready" | "error";

/** A running subagent's todos and processes change without a chat event. */
const RUNNING_REFRESH_MS = 3_000;

export function parseTaskActivity(value: unknown): TaskActivity | null {
  if (!isRecord(value) || !isRecord(value["task"])) return null;
  const task = parseTaskRow(value["task"]);
  const children = parseTaskUpdated(value["children"]);
  const processes = parseProcessSnapshot(value["processes"]);
  const todo = value["todo"] === null ? null : parseTodoDetails({ phases: value["todo"] })?.phases;
  if (task === null || children === null || processes === null || todo === undefined) return null;
  return { task, todo, children: children.tasks, processes };
}

export function useTaskActivity(source: DagSource | undefined, taskId: string | null) {
  const url = source === undefined || taskId === null
    ? ""
    : `/api/workspaces/${encodeURIComponent(source.wsId)}/chats/${encodeURIComponent(source.chatId)}/tasks/${encodeURIComponent(taskId)}/activity`;
  const enabled = url !== "" && source?.connected === true;
  const [binding, setBinding] = useState(url);
  const [activity, setActivity] = useState<TaskActivity | null>(null);
  const [status, setStatus] = useState<TaskActivityStatus>("idle");
  const [epoch, setEpoch] = useState(0);

  if (binding !== url) {
    setBinding(url);
    setActivity(null);
    setStatus("idle");
  }

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void apiJson<unknown>(url, { signal: controller.signal }).then((value) => {
      if (controller.signal.aborted) return;
      const parsed = parseTaskActivity(value);
      if (parsed !== null) setActivity(parsed);
      setStatus(parsed === null ? "error" : "ready");
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      if (error instanceof Error) setStatus("error");
      else throw error;
    });
    return () => controller.abort();
  }, [url, enabled, epoch]);

  const running = activity?.task.status === "running";
  useEffect(() => {
    if (!enabled || !running) return undefined;
    const timer = window.setInterval(() => setEpoch((value) => value + 1), RUNNING_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [enabled, running]);

  return {
    activity,
    status: enabled ? (status === "idle" ? "loading" : status) : "idle",
  } as const;
}
