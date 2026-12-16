import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { ContentBlock } from "../../lib/chatWs";
import type { UiMessage } from "./chatEntries";

export interface CopyInclude {
  readonly thinking: boolean;
  readonly tools: boolean;
}

export const DEFAULT_COPY_INCLUDE: CopyInclude = { thinking: false, tools: false };

/** One unit of copied content. Every format renders the same segment list,
 * so Markdown, text and HTML always carry the same blocks. */
export type CopySegment =
  | { readonly kind: "heading"; readonly text: string }
  | { readonly kind: "markdown"; readonly text: string }
  | { readonly kind: "thinking"; readonly text: string }
  | {
    readonly kind: "tool";
    readonly name: string;
    readonly input: string | undefined;
    readonly output: string;
    readonly isError: boolean;
  };

export interface CopyLabels {
  readonly user: string;
  readonly assistant: string;
  readonly thinking: string;
  readonly input: string;
  readonly output: string;
  readonly error: string;
}

export type CopyFormat = "markdown" | "text" | "html";

export interface CopyPayload {
  readonly text: string;
  readonly html?: string;
}

const TOOL_KINDS: ReadonlySet<string> = new Set(["tool", "toolCall", "toolResult"]);

function isToolBlock(block: ContentBlock): boolean {
  return TOOL_KINDS.has(block.kind);
}

function toolInput(args: unknown): string | undefined {
  if (args === undefined || args === null) return undefined;
  if (typeof args === "string") return args;
  return JSON.stringify(args, null, 2);
}

export function toolSegment(name: string, args: unknown, output: string, isError: boolean): CopySegment {
  return { kind: "tool", name, input: toolInput(args), output, isError };
}

export function blockSegments(block: ContentBlock, include: CopyInclude): readonly CopySegment[] {
  if (block.kind === "thinking") {
    const text = block.thinking ?? block.text ?? "";
    return include.thinking && text.length > 0 ? [{ kind: "thinking", text }] : [];
  }
  if (isToolBlock(block)) {
    return include.tools ? [toolSegment(block.name ?? "", block.arguments, block.text ?? "", block.isError ?? false)] : [];
  }
  if (block.kind === "image" || block.kind === "image_ref") return [];
  const text = block.text ?? "";
  return text.length > 0 ? [{ kind: "markdown", text }] : [];
}

export function hasCopyableProse(message: UiMessage): boolean {
  return (message.blocks ?? []).some((block) => blockSegments(block, DEFAULT_COPY_INCLUDE).length > 0);
}

export function messageSegments(message: UiMessage, include: CopyInclude): readonly CopySegment[] {
  return (message.blocks ?? []).flatMap((block) => blockSegments(block, include));
}

export interface ThreadCopyMessage {
  readonly role: "user" | "assistant";
  readonly message: UiMessage;
}

export function threadSegments(
  messages: readonly ThreadCopyMessage[],
  include: CopyInclude,
  labels: CopyLabels,
): readonly CopySegment[] {
  const segments: CopySegment[] = [];
  let previousRole: ThreadCopyMessage["role"] | undefined;
  for (const { role, message } of messages) {
    const body = messageSegments(message, include);
    if (body.length === 0) continue;
    // Consecutive assistant messages are one reply split by tool rounds:
    // they share a single heading, as they read in the transcript.
    if (role !== previousRole || role === "user") {
      segments.push({ kind: "heading", text: role === "user" ? labels.user : labels.assistant });
    }
    segments.push(...body);
    previousRole = role;
  }
  return segments;
}

/** A fence longer than every backtick run in the body, so code cannot close it. */
function fenceFor(body: string): string {
  let longest = 0;
  for (const run of body.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return "`".repeat(Math.max(3, longest + 1));
}

function fenced(body: string, language = ""): string {
  const fence = fenceFor(body);
  return `${fence}${language}\n${body}\n${fence}`;
}

function toolTitle(segment: Extract<CopySegment, { kind: "tool" }>, labels: CopyLabels): string {
  return segment.isError ? `${segment.name} (${labels.error})` : segment.name;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function segmentsToMarkdown(segments: readonly CopySegment[], labels: CopyLabels): string {
  return segments.map((segment) => {
    switch (segment.kind) {
      case "heading":
        return `## ${segment.text}`;
      case "markdown":
        return segment.text;
      case "thinking":
        return `<details>\n<summary>${escapeHtml(labels.thinking)}</summary>\n\n${segment.text}\n\n</details>`;
      case "tool": {
        const parts = [`<details>\n<summary>${escapeHtml(toolTitle(segment, labels))}</summary>`];
        if (segment.input !== undefined) parts.push(`${labels.input}:\n\n${fenced(segment.input, "json")}`);
        if (segment.output.length > 0) parts.push(`${labels.output}:\n\n${fenced(segment.output)}`);
        parts.push("</details>");
        return parts.join("\n\n");
      }
      default: {
        const unhandled: never = segment;
        throw new TypeError(`Unsupported copy segment: ${JSON.stringify(unhandled)}`);
      }
    }
  }).join("\n\n");
}

function markdownHtml(text: string): string {
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    flushSync(() => root.render(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, text)));
    return host.innerHTML;
  } finally {
    root.unmount();
  }
}

export function segmentsToHtml(segments: readonly CopySegment[], labels: CopyLabels): string {
  return segments.map((segment) => {
    switch (segment.kind) {
      case "heading":
        return `<h2>${escapeHtml(segment.text)}</h2>`;
      case "markdown":
        return markdownHtml(segment.text);
      case "thinking":
        return `<details><summary>${escapeHtml(labels.thinking)}</summary><pre>${escapeHtml(segment.text)}</pre></details>`;
      case "tool": {
        const parts = [`<details><summary>${escapeHtml(toolTitle(segment, labels))}</summary>`];
        if (segment.input !== undefined) parts.push(`<p>${escapeHtml(labels.input)}:</p><pre>${escapeHtml(segment.input)}</pre>`);
        if (segment.output.length > 0) parts.push(`<p>${escapeHtml(labels.output)}:</p><pre>${escapeHtml(segment.output)}</pre>`);
        parts.push("</details>");
        return parts.join("");
      }
      default: {
        const unhandled: never = segment;
        throw new TypeError(`Unsupported copy segment: ${JSON.stringify(unhandled)}`);
      }
    }
  }).join("\n");
}

const BLOCK_TAGS: ReadonlySet<string> = new Set([
  "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "table", "details", "hr",
]);

function plainText(node: Node, listDepth: number): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (!(node instanceof Element)) return "";
  const tag = node.tagName.toLowerCase();
  const inner = (): string => Array.from(node.childNodes, (child) => plainText(child, listDepth)).join("");
  if (tag === "br") return "\n";
  if (tag === "pre") return `\n\n${(node.textContent ?? "").replace(/\n$/, "")}\n\n`;
  if (tag === "summary") return `${inner().trim()}\n`;
  if (tag === "tr") return `${Array.from(node.children, (cell) => plainText(cell, listDepth).trim()).join("\t")}\n`;
  if (tag === "ul" || tag === "ol") {
    const items = Array.from(node.children).filter((child) => child.tagName.toLowerCase() === "li");
    const lines = items.map((item, index) => {
      const marker = tag === "ol" ? `${index + 1}. ` : "- ";
      const body = Array.from(item.childNodes, (child) => plainText(child, listDepth + 1)).join("")
        .trim()
        .replace(/\n{2,}/g, "\n");
      return `${"  ".repeat(listDepth)}${marker}${body}`;
    });
    return `\n\n${lines.join("\n")}\n\n`;
  }
  if (BLOCK_TAGS.has(tag)) return `\n\n${inner().trim()}\n\n`;
  return inner();
}

export function htmlToPlainText(html: string): string {
  const host = document.createElement("div");
  host.innerHTML = html;
  return plainText(host, 0).replace(/\n{3,}/g, "\n\n").trim();
}

export function formatSegments(segments: readonly CopySegment[], format: CopyFormat, labels: CopyLabels): CopyPayload {
  switch (format) {
    case "markdown":
      return { text: segmentsToMarkdown(segments, labels) };
    case "text":
      return { text: htmlToPlainText(segmentsToHtml(segments, labels)) };
    case "html": {
      const html = segmentsToHtml(segments, labels);
      return { text: htmlToPlainText(html), html };
    }
    default: {
      const unhandled: never = format;
      throw new TypeError(`Unsupported copy format: ${String(unhandled)}`);
    }
  }
}
