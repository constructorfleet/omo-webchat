import type { CommandEntry } from "../../lib/chatWs";

export type CommandPrefix = "/" | "$";

/** Invocation marker advertised by the provider; legacy entries are slash commands. */
export function commandPrefix(command: CommandEntry): CommandPrefix {
  return command.syntax === "dollar" ? "$" : "/";
}

/** Whether text names a provider extension command. omo runs those
 *  immediately, even mid-run, so they skip the send queue; skills
 *  (/skill:name), prompt templates, and plain text become model input and
 *  wait. The name ends at the first space, as omo parses it. */
export function invokesExtensionCommand(text: string, commands: readonly CommandEntry[]): boolean {
  if (!text.startsWith("/")) return false;
  const space = text.indexOf(" ");
  const name = text.slice(1, space === -1 ? undefined : space);
  return name !== "" && commands.some((command) => command.name === name && command.source === "extension");
}

export function matchCommands(
  commands: readonly CommandEntry[],
  query: string,
): readonly CommandEntry[] {
  if (query === "") return commands;
  const needle = query.toLowerCase();
  const prefixed: CommandEntry[] = [];
  const contained: CommandEntry[] = [];
  for (const command of commands) {
    const name = command.name.toLowerCase();
    if (name.startsWith(needle)) prefixed.push(command);
    else if (name.includes(needle)) contained.push(command);
  }
  return [...prefixed, ...contained];
}

export interface CommandTrigger {
  readonly start: number;
  readonly query: string;
  readonly prefix: CommandPrefix;
}

export function scanTrigger<const Marker extends string>(
  input: string,
  caret: number,
  markers: readonly Marker[],
): { readonly start: number; readonly query: string; readonly marker: Marker } | null {
  if (caret <= 0) return null;
  const prev = input[caret - 1];
  if (prev === " " || prev === "\n" || prev === "\t") return null;
  for (let i = caret - 1; i >= 0; i -= 1) {
    const ch = input[i];
    const marker = markers.find((candidate) => candidate === ch);
    if (marker !== undefined) {
      const before = i === 0 ? " " : input[i - 1];
      if (before === " " || before === "\n" || before === "\t") {
        return { start: i, query: input.slice(i + 1, caret), marker };
      }
      return null;
    }
    if (ch === " " || ch === "\n" || ch === "\t") return null;
  }
  return null;
}

/** Finds a slash or dollar command trigger at the caret position. Mirrors the
 *  @-mention boundary rule: the trigger starts a whitespace-delimited token,
 *  and the caret remains inside that token. */
export function detectCommandTrigger(input: string, caret: number): CommandTrigger | null {
  const trigger = scanTrigger(input, caret, ["/", "$"]);
  if (trigger === null) return null;
  return { start: trigger.start, query: trigger.query, prefix: trigger.marker };
}
