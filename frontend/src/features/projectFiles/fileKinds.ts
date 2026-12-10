export type FileKind =
  | { readonly kind: "text"; readonly language: string }
  | { readonly kind: "image" }
  | { readonly kind: "video" }
  | { readonly kind: "audio" }
  | { readonly kind: "binary" }
  /** Unknown extension: probe the text read, which answers 415 for binary. */
  | { readonly kind: "probe" };

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  json: "json", jsonc: "json", json5: "json", har: "json",
  md: "markdown", markdown: "markdown", mdx: "mdx",
  css: "css", scss: "scss", sass: "scss", less: "less",
  html: "html", htm: "html", vue: "html", svelte: "html",
  go: "go", py: "python", pyi: "python", rs: "rust", java: "java",
  kt: "kotlin", kts: "kotlin", scala: "scala", swift: "swift", dart: "dart",
  c: "cpp", h: "cpp", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp",
  m: "objective-c", cs: "csharp", fs: "fsharp", rb: "ruby", php: "php",
  pl: "perl", lua: "lua", r: "r", jl: "julia", ex: "elixir", exs: "elixir", clj: "clojure",
  sh: "shell", bash: "shell", zsh: "shell", fish: "shell", ps1: "powershell",
  bat: "bat", cmd: "bat",
  yaml: "yaml", yml: "yaml", toml: "ini", ini: "ini", cfg: "ini", conf: "ini", env: "ini",
  properties: "ini", editorconfig: "ini",
  sql: "sql", graphql: "graphql", gql: "graphql", proto: "protobuf",
  xml: "xml", xsd: "xml", plist: "xml", csproj: "xml",
  dockerfile: "dockerfile", tf: "hcl", hcl: "hcl", sol: "solidity",
  txt: "plaintext", log: "plaintext", csv: "plaintext", tsv: "plaintext", lock: "plaintext",
  gitignore: "plaintext", dockerignore: "plaintext", npmrc: "ini",
};

const LANGUAGE_BY_NAME: Readonly<Record<string, string>> = {
  dockerfile: "dockerfile", containerfile: "dockerfile",
  makefile: "plaintext", gnumakefile: "plaintext", justfile: "plaintext",
  license: "plaintext", readme: "markdown", "go.mod": "go", "go.sum": "plaintext",
  ".bashrc": "shell", ".zshrc": "shell", ".profile": "shell",
};

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico"]);
const VIDEO_EXTENSIONS = new Set(["mp4", "m4v", "webm", "mov", "ogv"]);
const AUDIO_EXTENSIONS = new Set(["mp3", "wav", "ogg", "oga", "m4a", "flac"]);
const BINARY_EXTENSIONS = new Set([
  "zip", "gz", "tgz", "bz2", "xz", "zst", "7z", "rar", "tar", "jar", "war",
  "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt",
  "exe", "dll", "so", "dylib", "a", "o", "bin", "class", "wasm", "pyc",
  "ttf", "otf", "woff", "woff2", "eot", "psd", "sqlite", "db", "iso", "dmg",
]);

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot + 1).toLowerCase();
}

/** Maps a file name to its viewer and Monaco language. */
export function fileKindOf(name: string): FileKind {
  const lower = name.toLowerCase();
  const byName = LANGUAGE_BY_NAME[lower];
  if (byName !== undefined) return { kind: "text", language: byName };
  if (lower.startsWith("dockerfile.") || lower.endsWith(".dockerfile")) return { kind: "text", language: "dockerfile" };
  // Dotfiles like .gitignore have no extension by extensionOf; use the bare name.
  const ext = extensionOf(lower) || (lower.startsWith(".") ? lower.slice(1) : "");
  if (IMAGE_EXTENSIONS.has(ext)) return { kind: "image" };
  if (VIDEO_EXTENSIONS.has(ext)) return { kind: "video" };
  if (AUDIO_EXTENSIONS.has(ext)) return { kind: "audio" };
  if (BINARY_EXTENSIONS.has(ext)) return { kind: "binary" };
  const language = LANGUAGE_BY_EXTENSION[ext];
  return language === undefined ? { kind: "probe" } : { kind: "text", language };
}
