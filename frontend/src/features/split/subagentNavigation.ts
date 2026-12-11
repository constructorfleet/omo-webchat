import { createContext, useContext } from "react";
import { isRecord } from "../../lib/chatWsParseFields";
import type { ActivityTask } from "./activityTypes";

/** Opens a subagent's transcript by its omo task id. Absent outside a chat pane. */
export type OpenSubagent = (taskId: string) => void;

export const SubagentNavigationContext = createContext<OpenSubagent | null>(null);
export const SubagentTasksContext = createContext<ReadonlyMap<string, ActivityTask>>(new Map());

export function useOpenSubagent(): OpenSubagent | null {
  return useContext(SubagentNavigationContext);
}

const TASK_ID = /^[A-Za-z0-9_-]{1,128}$/;

function taskIdOf(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  const id = value["task_id"];
  return typeof id === "string" && TASK_ID.test(id) ? id : undefined;
}

/**
 * Task ids a `task` tool result names: one launch carries `task_id`, a batch
 * launch carries `items[].task_id`. Anything else names none.
 */
export function subagentTaskIds(details: unknown): readonly string[] {
  const single = taskIdOf(details);
  if (single !== undefined) return [single];
  const items = isRecord(details) ? details["items"] : undefined;
  if (!Array.isArray(items)) return [];
  const ids: string[] = [];
  for (const item of items) {
    const id = taskIdOf(item);
    if (id !== undefined && !ids.includes(id)) ids.push(id);
  }
  return ids;
}
