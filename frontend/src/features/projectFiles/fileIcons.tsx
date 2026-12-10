import type { ReactNode } from "react";
import { fileKindOf } from "./fileKinds";

type IconKind = "image" | "video" | "audio" | "code" | "data" | "doc" | "binary" | "file";

const DATA_LANGUAGES = new Set(["json", "yaml", "ini", "xml", "sql", "graphql", "protobuf", "hcl"]);
const DOC_LANGUAGES = new Set(["markdown", "mdx", "plaintext"]);

function iconKindOf(name: string): IconKind {
  const kind = fileKindOf(name);
  switch (kind.kind) {
    case "image":
    case "video":
    case "audio":
    case "binary":
      return kind.kind;
    case "probe":
      return "file";
    case "text":
      if (DATA_LANGUAGES.has(kind.language)) return "data";
      return DOC_LANGUAGES.has(kind.language) ? "doc" : "code";
  }
}

const PAGE = "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z";
const FOLD = "M14 2v4a2 2 0 0 0 2 2h4";

const GLYPHS: Readonly<Record<IconKind, ReactNode>> = {
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
    </>
  ),
  video: (
    <>
      <rect x="2" y="5" width="14" height="14" rx="2" />
      <path d="m22 8-6 4 6 4Z" />
    </>
  ),
  audio: (
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>
  ),
  code: (
    <>
      <path d={PAGE} />
      <path d={FOLD} />
      <path d="m10 13-2 2 2 2M14 13l2 2-2 2" />
    </>
  ),
  data: (
    <>
      <path d={PAGE} />
      <path d={FOLD} />
      <path d="M10 12a1 1 0 0 0-1 1v1a1 1 0 0 1-1 1 1 1 0 0 1 1 1v1a1 1 0 0 0 1 1M14 18a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-1a1 1 0 0 0-1-1" />
    </>
  ),
  doc: (
    <>
      <path d={PAGE} />
      <path d={FOLD} />
      <path d="M8 13h8M8 17h5" />
    </>
  ),
  binary: (
    <>
      <path d={PAGE} />
      <path d={FOLD} />
      <path d="M10 12v6M14 12h2v6h-2Z" />
    </>
  ),
  file: (
    <>
      <path d={PAGE} />
      <path d={FOLD} />
    </>
  ),
};

export function FileTypeIcon({ name, size = 14 }: { readonly name: string; readonly size?: number }) {
  const kind = iconKindOf(name);
  return (
    <svg
      className={`th-pfiles-icon th-pfiles-icon--${kind}`}
      data-th-file-icon={kind}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={true}
    >
      {GLYPHS[kind]}
    </svg>
  );
}
