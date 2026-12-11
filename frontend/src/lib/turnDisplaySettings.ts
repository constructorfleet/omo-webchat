import { apiJson } from "./api";
import { isRecord } from "./chatWsParseFields";

export const TURN_DISPLAY_BLOCKS = [
  "thinking",
  "tools",
  "subagents",
  "summaries",
  "hooks",
  "answers",
] as const;

export const TURN_DISPLAY_MODES = ["hide", "minimal", "collapsed", "expanded"] as const;

export type TurnBlockType = (typeof TURN_DISPLAY_BLOCKS)[number];
export type TurnDisplayMode = (typeof TURN_DISPLAY_MODES)[number];
export type TurnDisplaySource = "default" | "user" | "project" | "conversation";
export type TurnDisplaySettings = Partial<Record<TurnBlockType, TurnDisplayMode>>;

export interface ResolvedTurnDisplay {
  readonly mode: TurnDisplayMode;
  readonly source: TurnDisplaySource;
}

export interface TurnDisplayData {
  readonly modes: TurnDisplaySettings;
  readonly resolved: Readonly<Record<TurnBlockType, ResolvedTurnDisplay>>;
  readonly inheritedResolved: Readonly<Record<TurnBlockType, ResolvedTurnDisplay>>;
}

export type TurnDisplayScope =
  | { readonly kind: "user" }
  | { readonly kind: "project"; readonly wsId: string }
  | { readonly kind: "conversation"; readonly wsId: string; readonly chatId: string };

const modeSet: ReadonlySet<string> = new Set(TURN_DISPLAY_MODES);
const sourceSet: ReadonlySet<string> = new Set(["default", "user", "project", "conversation"]);

function isTurnDisplayMode(value: unknown): value is TurnDisplayMode {
  return typeof value === "string" && modeSet.has(value);
}

function isTurnDisplaySource(value: unknown): value is TurnDisplaySource {
  return typeof value === "string" && sourceSet.has(value);
}

function parseSettings(value: unknown): TurnDisplaySettings {
  if (!isRecord(value)) throw new TypeError("Invalid turn display settings");
  const settings: Partial<Record<TurnBlockType, TurnDisplayMode>> = {};
  for (const block of TURN_DISPLAY_BLOCKS) {
    const mode = value[block];
    if (mode === undefined) continue;
    if (!isTurnDisplayMode(mode)) throw new TypeError("Invalid turn display mode");
    settings[block] = mode;
  }
  return settings;
}

function parseResolved(value: unknown): Readonly<Record<TurnBlockType, ResolvedTurnDisplay>> {
  if (!isRecord(value)) throw new TypeError("Invalid resolved turn display settings");
  const parseEntry = (block: TurnBlockType): ResolvedTurnDisplay => {
    const entry = value[block];
    if (!isRecord(entry) || !isTurnDisplayMode(entry["mode"]) || !isTurnDisplaySource(entry["source"])) {
      throw new TypeError("Invalid resolved turn display setting");
    }
    return { mode: entry["mode"], source: entry["source"] };
  };
  return {
    thinking: parseEntry("thinking"),
    tools: parseEntry("tools"),
    subagents: parseEntry("subagents"),
    summaries: parseEntry("summaries"),
    hooks: parseEntry("hooks"),
    answers: parseEntry("answers"),
  };
}

function parseScopeResponse(value: unknown): TurnDisplayData {
  if (!isRecord(value)) throw new TypeError("Invalid turn display response");
  return {
    modes: parseSettings(value["modes"]),
    resolved: parseResolved(value["resolved"]),
    inheritedResolved: parseResolved(value["inheritedResolved"]),
  };
}

function pathFor(scope: TurnDisplayScope): string {
  switch (scope.kind) {
    case "user":
      return "/api/me/turn-display";
    case "project":
      return `/api/workspaces/${encodeURIComponent(scope.wsId)}/turn-display`;
    case "conversation":
      return `/api/workspaces/${encodeURIComponent(scope.wsId)}/chats/${encodeURIComponent(scope.chatId)}/turn-display`;
  }
}

function parseConversationResponse(value: unknown): TurnDisplayData {
  if (!isRecord(value)) throw new TypeError("Invalid conversation turn display response");
  return {
    modes: parseSettings(value["conversation"]),
    resolved: parseResolved(value["resolved"]),
    inheritedResolved: parseResolved(value["inheritedResolved"]),
  };
}

function parseResponse(scope: TurnDisplayScope, value: unknown): TurnDisplayData {
  switch (scope.kind) {
    case "user":
    case "project":
      return parseScopeResponse(value);
    case "conversation":
      return parseConversationResponse(value);
  }
}

export async function getTurnDisplaySettings(
  scope: TurnDisplayScope,
  signal?: AbortSignal,
): Promise<TurnDisplayData> {
  return parseResponse(scope, await apiJson<unknown>(pathFor(scope), signal ? { signal } : {}));
}

export async function setTurnDisplayMode(
  scope: TurnDisplayScope,
  block: TurnBlockType,
  mode: TurnDisplayMode | undefined,
): Promise<TurnDisplayData> {
  const response = await apiJson<unknown>(pathFor(scope), {
    method: "PATCH",
    body: { modes: { [block]: mode ?? null } },
  });
  return parseResponse(scope, response);
}
