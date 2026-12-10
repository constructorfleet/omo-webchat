import { useEffect, useRef } from "react";
import type { KeyboardEvent } from "react";
import { IconChevron, IconFolder, IconFolderOpen } from "../../components/icons";
import { useT } from "../../i18n";
import { joinPath } from "../../lib/path";
import type { FsEntry } from "../terminal/terminal";
import { FileTypeIcon } from "./fileIcons";

export type DirState =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "loaded"; readonly entries: readonly FsEntry[] };

export interface ProjectFileTreeProps {
  readonly rootPath: string;
  readonly dirs: Readonly<Record<string, DirState>>;
  readonly expanded: ReadonlySet<string>;
  readonly focusedPath: string | null;
  readonly openPath: string | null;
  readonly label: string;
  readonly onFocusPath: (path: string) => void;
  readonly onToggleDir: (path: string, expand: boolean) => void;
  readonly onOpenFile: (path: string, entry: FsEntry) => void;
  readonly onRetry: (path: string) => void;
}

interface EntryRow {
  readonly type: "entry";
  readonly path: string;
  readonly parent: string;
  readonly entry: FsEntry;
  readonly depth: number;
}

interface StatusRow {
  readonly type: "status";
  readonly key: string;
  readonly dir: string;
  readonly depth: number;
  readonly state: "loading" | "error" | "empty";
  readonly message?: string;
}

type Row = EntryRow | StatusRow;

function sortEntries(entries: readonly FsEntry[]): FsEntry[] {
  return [...entries].sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
}

function visibleRows(dir: string, depth: number, dirs: Readonly<Record<string, DirState>>, expanded: ReadonlySet<string>): Row[] {
  const state = dirs[dir];
  if (state === undefined || state.status === "loading") {
    return [{ type: "status", key: `${dir}#loading`, dir, depth, state: "loading" }];
  }
  if (state.status === "error") {
    return [{ type: "status", key: `${dir}#error`, dir, depth, state: "error", message: state.message }];
  }
  if (state.entries.length === 0) return [{ type: "status", key: `${dir}#empty`, dir, depth, state: "empty" }];
  const rows: Row[] = [];
  for (const entry of sortEntries(state.entries)) {
    const path = joinPath(dir, entry.name);
    rows.push({ type: "entry", path, parent: dir, entry, depth });
    if (entry.isDir && expanded.has(path)) rows.push(...visibleRows(path, depth + 1, dirs, expanded));
  }
  return rows;
}

const INDENT_BASE = 8;
const INDENT_STEP = 14;

export function ProjectFileTree({
  rootPath, dirs, expanded, focusedPath, openPath, label, onFocusPath, onToggleDir, onOpenFile, onRetry,
}: ProjectFileTreeProps) {
  const { t } = useT();
  const treeRef = useRef<HTMLDivElement>(null);
  const rows = visibleRows(rootPath, 0, dirs, expanded);
  const entries = rows.filter((row): row is EntryRow => row.type === "entry");
  const tabStop = entries.find((row) => row.path === focusedPath)?.path ?? entries[0]?.path ?? null;
  const focusPendingRef = useRef(false);

  useEffect(() => {
    if (!focusPendingRef.current || focusedPath === null) return;
    focusPendingRef.current = false;
    const target = [...(treeRef.current?.querySelectorAll<HTMLElement>("[data-th-tree-path]") ?? [])]
      .find((element) => element.dataset["thTreePath"] === focusedPath);
    target?.focus();
  }, [focusedPath]);

  const moveFocus = (path: string): void => {
    focusPendingRef.current = true;
    onFocusPath(path);
  };

  const activate = (row: EntryRow): void => {
    onFocusPath(row.path);
    if (row.entry.isDir) onToggleDir(row.path, !expanded.has(row.path));
    else onOpenFile(row.path, row.entry);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const index = entries.findIndex((row) => row.path === tabStop);
    const current = entries[index];
    if (current === undefined) return;
    const isOpenDir = current.entry.isDir && expanded.has(current.path);
    let next: EntryRow | undefined;
    switch (event.key) {
      case "ArrowDown":
        next = entries[index + 1];
        break;
      case "ArrowUp":
        next = entries[index - 1];
        break;
      case "Home":
        next = entries[0];
        break;
      case "End":
        next = entries[entries.length - 1];
        break;
      case "ArrowRight":
        if (!current.entry.isDir) return;
        if (!isOpenDir) onToggleDir(current.path, true);
        else next = entries[index + 1]?.parent === current.path ? entries[index + 1] : undefined;
        break;
      case "ArrowLeft":
        if (isOpenDir) onToggleDir(current.path, false);
        else next = entries.find((row) => row.path === current.parent);
        break;
      case "Enter":
      case " ":
        activate(current);
        break;
      default:
        return;
    }
    event.preventDefault();
    if (next !== undefined) moveFocus(next.path);
  };

  return (
    <div ref={treeRef} className="th-pfiles-tree" role="tree" aria-label={label} onKeyDown={onKeyDown}>
      {rows.map((row) => {
        const indent = { paddingLeft: INDENT_BASE + row.depth * INDENT_STEP };
        if (row.type === "status") {
          return (
            <div key={row.key} className={`th-pfiles-status${row.state === "error" ? " th-pfiles-status--error" : ""}`} style={indent} role="none">
              {row.state === "loading" ? t("projectFiles.loading") : row.state === "empty" ? t("files.empty") : (
                <>
                  <span>{row.message}</span>
                  <button type="button" className="th-btn th-btn--ghost" onClick={() => onRetry(row.dir)}>
                    {t("files.retry")}
                  </button>
                </>
              )}
            </div>
          );
        }
        const isDir = row.entry.isDir;
        const open = isDir && expanded.has(row.path);
        return (
          <div
            key={row.path}
            className={`th-pfiles-row${row.path === openPath ? " th-pfiles-row--open" : ""}`}
            style={indent}
            role="treeitem"
            aria-level={row.depth + 1}
            aria-expanded={isDir ? open : undefined}
            aria-selected={row.path === openPath}
            tabIndex={row.path === tabStop ? 0 : -1}
            title={row.entry.name}
            data-th-tree-path={row.path}
            onFocus={() => onFocusPath(row.path)}
            onClick={() => activate(row)}
          >
            <span className={`th-pfiles-chevron${open ? " th-pfiles-chevron--open" : ""}`} aria-hidden="true">
              {isDir ? <IconChevron size={12} /> : null}
            </span>
            {isDir ? (open ? <IconFolderOpen size={14} /> : <IconFolder size={14} />) : <FileTypeIcon name={row.entry.name} />}
            <span className="th-pfiles-name">{row.entry.name}</span>
          </div>
        );
      })}
    </div>
  );
}
