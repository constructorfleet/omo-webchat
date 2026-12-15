import { applyEdits, findNodeAtLocation, modify, parseTree } from "jsonc-parser";
import type { ModelInfo } from "../../lib/contract/types_gen";
import { parseOmoConfig } from "../omoConfig/omoConfigFormat";

/**
 * Top-level omo config key. omo skips a matching model in every category and
 * agent chain, task pin and model profile. An entry is `provider/model`, a bare
 * model id, or a `*` pattern such as `claude-fable-*`.
 */
export const EXCLUDE_MODELS_KEY = "exclude_models";

export interface ModelRow {
  /** `provider/modelId`, or the raw entry for an excluded model missing from the catalog. */
  readonly key: string;
  readonly provider: string;
  readonly modelId: string;
  readonly name: string;
  readonly excluded: boolean;
  /** A `*` pattern that excludes the model; only the full config editor can change it. */
  readonly pattern: string | null;
}

const FORMAT = { formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" } } as const;

interface ExcludeList {
  readonly present: boolean;
  readonly entries: readonly string[];
}

function readList(content: string): ExcludeList | null {
  const parsed = parseOmoConfig(content, "json");
  if (parsed.value === null) return null;
  const raw = parsed.value[EXCLUDE_MODELS_KEY];
  if (raw === undefined) return { present: false, entries: [] };
  if (!Array.isArray(raw) || !raw.every((entry): entry is string => typeof entry === "string")) return null;
  return { present: true, entries: raw };
}

/** The `exclude_models` entries, or null when the config or the key cannot be edited safely. */
export function readExcludedModels(content: string): readonly string[] | null {
  return readList(content)?.entries ?? null;
}

export function isExclusionPattern(entry: string): boolean {
  return entry.includes("*");
}

function globMatches(pattern: string, subject: string): boolean {
  const source = pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${source}$`).test(subject);
}

function exactMatches(entry: string, provider: string, modelId: string): boolean {
  const value = entry.trim();
  return value !== "" && !isExclusionPattern(value) && (value === `${provider}/${modelId}` || value === modelId);
}

/** Mirrors omo: entries with a slash match `provider/model`, bare entries match the model id. */
export function exclusionMatches(entry: string, provider: string, modelId: string): boolean {
  const value = entry.trim();
  if (!isExclusionPattern(value)) return exactMatches(value, provider, modelId);
  return globMatches(value, value.includes("/") ? `${provider}/${modelId}` : modelId);
}

/** Catalog models plus excluded entries the catalog no longer lists, sorted by provider then name. */
export function buildModelRows(catalog: readonly ModelInfo[], entries: readonly string[]): readonly ModelRow[] {
  const rows: ModelRow[] = catalog.map((model) => {
    const matches = entries.filter((entry) => exclusionMatches(entry, model.provider, model.modelId));
    return {
      key: `${model.provider}/${model.modelId}`,
      provider: model.provider,
      modelId: model.modelId,
      name: model.name ?? model.modelId,
      excluded: matches.length > 0,
      pattern: matches.find(isExclusionPattern) ?? null,
    };
  });
  const seen = new Set(rows.map((row) => row.key));
  for (const raw of entries) {
    const entry = raw.trim();
    if (entry === "" || isExclusionPattern(entry) || seen.has(entry)) continue;
    if (catalog.some((model) => exactMatches(entry, model.provider, model.modelId))) continue;
    seen.add(entry);
    const slash = entry.indexOf("/");
    const modelId = slash < 0 ? entry : entry.slice(slash + 1);
    rows.push({
      key: entry,
      provider: slash < 0 ? "" : entry.slice(0, slash),
      modelId,
      name: modelId,
      excluded: true,
      pattern: null,
    });
  }
  return rows.sort((a, b) => a.provider.localeCompare(b.provider) || a.name.localeCompare(b.name));
}

/**
 * Cuts one `exclude_models` item with its separator. jsonc-parser's own removal
 * corrupts the last item of a single-line array, so this slices by node offsets.
 */
function removeItem(content: string, index: number): string {
  const root = parseTree(content);
  const items = (root === undefined ? undefined : findNodeAtLocation(root, [EXCLUDE_MODELS_KEY]))?.children ?? [];
  const item = items[index];
  if (item === undefined) throw new Error(`exclude_models has no item ${index}`);
  const following = items[index + 1];
  const previous = items[index - 1];
  if (following !== undefined) return content.slice(0, item.offset) + content.slice(following.offset);
  const start = previous === undefined ? item.offset : previous.offset + previous.length;
  return content.slice(0, start) + content.slice(item.offset + item.length);
}

/**
 * Adds `provider/modelId` to `exclude_models`, or removes every exact entry for
 * the model, editing the JSONC text in place so comments and layout survive.
 */
export function setModelExcluded(content: string, provider: string, modelId: string, excluded: boolean): string {
  const list = readList(content);
  if (list === null) throw new Error("exclude_models is not an editable string list");
  const matching = list.entries.flatMap((entry, index) => (exactMatches(entry, provider, modelId) ? [index] : []));
  if (excluded) {
    if (matching.length > 0) return content;
    const key = provider === "" ? modelId : `${provider}/${modelId}`;
    const edits = list.present
      ? modify(content, [EXCLUDE_MODELS_KEY, -1], key, FORMAT)
      : modify(content, [EXCLUDE_MODELS_KEY], [key], FORMAT);
    return applyEdits(content, edits);
  }
  if (matching.length === 0) return content;
  if (matching.length === list.entries.length) {
    return applyEdits(content, modify(content, [EXCLUDE_MODELS_KEY], undefined, FORMAT));
  }
  return [...matching].reverse().reduce(removeItem, content);
}
