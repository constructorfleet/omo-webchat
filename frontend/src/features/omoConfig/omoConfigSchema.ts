import { isRecord } from "../../lib/chatWsParseFields";

export type OmoConfigSchema = Record<string, unknown>;

export function schemaObject(value: unknown): OmoConfigSchema | null {
  return isRecord(value) ? value : null;
}
