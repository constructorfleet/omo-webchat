import type { CopySegment } from "./transcriptCopy";

export type SecretBlockKind = "tool" | "thinking" | "message";

/** A copied block whose text looks like it carries a credential. */
export interface CopySecret {
  readonly kind: SecretBlockKind;
  /** Tool name for tool blocks. */
  readonly name?: string;
}

// Known token shapes with enough structure that prose will not match.
const TOKEN_PATTERNS: readonly RegExp[] = [
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}\b/,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/,
  /\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{20,}\b/,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/,
  /\bnpm_[A-Za-z0-9]{36}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  /\bAuthorization\s*:\s*(?:Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/i,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}={0,2}\b/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i,
];

// KEY=value forms (including prefixed names such as DB_PASSWORD) whose value
// looks like an actual credential rather than a placeholder or reference.
const CREDENTIAL_ASSIGNMENT = /\b(?:[A-Za-z0-9]+[_-])*(?:api[_-]?key|secret(?:[_-]?key)?|access[_-]?key|client[_-]?secret|auth[_-]?token|refresh[_-]?token|session[_-]?secret|token|password|passwd|pwd)\b["']?\s*[:=]\s*(?:"([^"]*)"|'([^']*)'|([^\s"',;`]+))/gi;

const PLACEHOLDERS: ReadonlySet<string> = new Set([
  "example", "sample", "placeholder", "changeme", "change-me", "redacted",
  "password", "passwd", "secret", "token", "null", "undefined", "true",
  "false", "none", "nil",
]);

function looksLikeSecretValue(raw: string): boolean {
  const value = raw.trim().replace(/[.,;:!?)]+$/, "");
  if (value.length < 6) return false;
  if (PLACEHOLDERS.has(value.toLowerCase())) return false;
  if (/^[<\[{$%]/.test(value)) return false;
  // Member access (req.body.password) and dotted identifiers are references.
  if (/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/.test(value)) return false;
  return true;
}

function hasLikelySecret(text: string): boolean {
  if (TOKEN_PATTERNS.some((pattern) => pattern.test(text))) return true;
  CREDENTIAL_ASSIGNMENT.lastIndex = 0;
  for (const match of text.matchAll(CREDENTIAL_ASSIGNMENT)) {
    const value = match[1] ?? match[2] ?? match[3] ?? "";
    if (looksLikeSecretValue(value)) return true;
  }
  return false;
}

/** Finds copied blocks whose input, output or text looks like a secret. */
export function findLikelySecrets(segments: readonly CopySegment[]): readonly CopySecret[] {
  const secrets: CopySecret[] = [];
  for (const segment of segments) {
    switch (segment.kind) {
      case "tool": {
        const content = segment.input === undefined ? segment.output : `${segment.input}\n${segment.output}`;
        if (hasLikelySecret(content)) secrets.push({ kind: "tool", name: segment.name });
        break;
      }
      case "thinking":
        if (hasLikelySecret(segment.text)) secrets.push({ kind: "thinking" });
        break;
      case "markdown":
        if (hasLikelySecret(segment.text)) secrets.push({ kind: "message" });
        break;
      case "heading":
        break;
      default: {
        const unhandled: never = segment;
        throw new TypeError(`Unsupported copy segment: ${JSON.stringify(unhandled)}`);
      }
    }
  }
  return secrets;
}
