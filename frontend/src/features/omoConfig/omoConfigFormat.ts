import { parse } from "jsonc-parser";
import type { ParseError } from "jsonc-parser";
import { parseDocument, stringify } from "yaml";
import { isRecord } from "../../lib/chatWsParseFields";

export type OmoConfigFormat = "json" | "yaml";

export interface ParsedOmoConfig {
  readonly value: Record<string, unknown> | null;
  readonly errors: readonly string[];
}

function parseJsonc(source: string): ParsedOmoConfig {
  const errors: ParseError[] = [];
  const value: unknown = parse(source, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length > 0) return { value: null, errors: ["Invalid JSON configuration."] };
  if (!isRecord(value)) return { value: null, errors: ["The configuration root must be an object."] };
  return { value, errors: [] };
}

function parseYaml(source: string): ParsedOmoConfig {
  const document = parseDocument(source, { prettyErrors: true, strict: true, stringKeys: true });
  if (document.errors.length > 0) {
    return { value: null, errors: document.errors.map((error) => error.message) };
  }
  const value: unknown = document.toJS();
  if (!isRecord(value)) return { value: null, errors: ["The configuration root must be an object."] };
  return { value, errors: [] };
}

export function parseOmoConfig(source: string, format: OmoConfigFormat): ParsedOmoConfig {
  switch (format) {
    case "json":
      return parseJsonc(source);
    case "yaml":
      return parseYaml(source);
    default:
      return format satisfies never;
  }
}

export function stringifyOmoConfig(value: Record<string, unknown>, format: OmoConfigFormat): string {
  switch (format) {
    case "json":
      return `${JSON.stringify(value, null, 2)}\n`;
    case "yaml":
      return stringify(value, { indent: 2 });
    default:
      return format satisfies never;
  }
}
