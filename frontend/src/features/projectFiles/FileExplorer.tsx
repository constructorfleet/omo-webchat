import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { IconCheck, IconDownload, IconTrash } from "../../components/icons";
import type { ToastKind } from "../../components/SessionTree";
import { useT } from "../../i18n";
import type { Translate } from "../../i18n";
import { ApiError, apiDownload } from "../../lib/api";
import { dirname, joinPath } from "../../lib/path";
import type { FsEntry } from "../terminal/terminal";
import { fileKindOf } from "./fileKinds";
import type { FileKind } from "./fileKinds";
import { FileTypeIcon } from "./fileIcons";
import { FileExplorerToolbar } from "./FileExplorerToolbar";
import { FileViewerBody } from "./FileViewerBody";
import type { FileView, OpenFile } from "./FileViewerBody";
import { formatSize } from "./projectFiles";
import type { FileSource } from "./projectFiles";
import { ProjectFileTree } from "./ProjectFileTree";
import type { DirState } from "./ProjectFileTree";
import "../../styles/project-files.css";

// allow: SIZE_OK — Keeps the tree, async file generations, editor save/discard lifecycle, and folder actions in one explorer owner.

export interface FileExplorerProps {
  readonly source: FileSource;
  /** Starting folder; "" asks the surface for its own root. */
  readonly rootPath: string;
  readonly treeLabel: string;
  readonly notify: (msg: string, kind?: ToastKind) => void;
  /** Unsaved edits; the owner confirms before closing while true. */
  readonly onDirtyChange: (dirty: boolean) => void;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
}

function initialView(kind: FileKind): FileView {
  switch (kind.kind) {
    case "image":
    case "video":
    case "audio":
      return { state: "media", kind: kind.kind };
    case "binary":
      return { state: "binary" };
    default:
      return { state: "loading" };
  }
}

function readFailureView(error: unknown, t: Translate): FileView {
  if (error instanceof ApiError && error.status === 415) return { state: "binary" };
  if (error instanceof ApiError && error.status === 413) return { state: "tooLarge" };
  return { state: "error", message: errorMessage(error, t("editor.loadError")) };
}

function isDirty(file: OpenFile | null): boolean {
  return file?.view.state === "text" && file.view.draft !== file.view.original;
}

function within(path: string, ancestor: string): boolean {
  return path === ancestor || path.startsWith(`${ancestor}/`);
}

export function FileExplorer({ source, rootPath: initialRoot, treeLabel, notify, onDirtyChange }: FileExplorerProps) {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const [rootPath, setRootPath] = useState(initialRoot);
  const [dirs, setDirs] = useState<Readonly<Record<string, DirState>>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const [folder, setFolder] = useState(initialRoot);
  const [file, setFile] = useState<OpenFile | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const mountedRef = useRef(true);
  const fileGenerationRef = useRef(0);
  const savingRef = useRef(false);
  const fileRef = useRef(file);
  fileRef.current = file;
  const dirty = isDirty(file);
  const { write, mkdir, remove } = source;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const loadDir = useCallback((path: string): void => {
    setDirs((current) => ({ ...current, [path]: { status: "loading" } }));
    source.list(path).then(
      (list) => {
        if (!mountedRef.current) return;
        setDirs((current) => ({ ...current, [list.path]: { status: "loaded", entries: list.entries }, [path]: { status: "loaded", entries: list.entries } }));
      },
      (error: unknown) => {
        if (!mountedRef.current) return;
        setDirs((current) => ({ ...current, [path]: { status: "error", message: errorMessage(error, t("files.error")) } }));
      },
    );
  }, [source, t]);

  useEffect(() => {
    setRootPath(initialRoot);
    setFolder(initialRoot);
    setDirs({ [initialRoot]: { status: "loading" } });
    setExpanded(new Set());
    source.list(initialRoot).then(
      (list) => {
        if (!mountedRef.current) return;
        // The server answers with the resolved path; children join onto it.
        setRootPath(list.path);
        setFolder(list.path);
        setDirs({ [list.path]: { status: "loaded", entries: list.entries } });
      },
      (error: unknown) => {
        if (!mountedRef.current) return;
        setDirs({ [initialRoot]: { status: "error", message: errorMessage(error, t("files.error")) } });
      },
    );
  }, [initialRoot, source, t]);

  const toggleDir = (path: string, expand: boolean): void => {
    setFolder(path);
    setExpanded((current) => {
      const next = new Set(current);
      if (expand) next.add(path);
      else next.delete(path);
      return next;
    });
    const state = dirs[path];
    if (expand && (state === undefined || state.status === "error")) loadDir(path);
  };

  const confirmDiscard = async (): Promise<boolean> => !isDirty(fileRef.current) || confirm({
    title: t("editor.unsaved"),
    message: t("editor.discardConfirm"),
    confirmLabel: t("editor.discard"),
    cancelLabel: t("common.cancel"),
    danger: true,
  });

  const openFile = async (path: string, entry: FsEntry): Promise<void> => {
    if (fileRef.current?.path === path || savingRef.current) return;
    if (!(await confirmDiscard())) return;
    const generation = ++fileGenerationRef.current;
    const kind = fileKindOf(entry.name);
    setFolder(dirname(path));
    setPreview(false);
    setFile({ path, name: entry.name, size: entry.size, view: initialView(kind) });
    if (kind.kind !== "text" && kind.kind !== "probe") return;
    const language = kind.kind === "text" ? kind.language : "plaintext";
    try {
      const read = await source.read(path);
      if (!mountedRef.current || generation !== fileGenerationRef.current) return;
      setFile({ path, name: entry.name, size: read.size, view: { state: "text", language, original: read.content, draft: read.content } });
    } catch (error) {
      if (!mountedRef.current || generation !== fileGenerationRef.current) return;
      setFile({ path, name: entry.name, size: entry.size, view: readFailureView(error, t) });
    }
  };

  const setDraft = (draft: string): void => {
    setFile((current) => (current?.view.state === "text" ? { ...current, view: { ...current.view, draft } } : current));
  };

  const save = async (): Promise<void> => {
    const current = fileRef.current;
    if (write === undefined || savingRef.current || current === null || current.view.state !== "text" || !isDirty(current)) return;
    const { path } = current;
    const content = current.view.draft;
    if (source.confirmChanges && !(await confirm({
      title: t("files.writeTitle"),
      message: t("files.writeConfirm", { path }),
      confirmLabel: t("editor.save"),
      cancelLabel: t("common.cancel"),
    }))) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await write(path, content);
      if (!mountedRef.current) return;
      setFile((latest) => (latest?.path === path && latest.view.state === "text"
        ? { ...latest, size: new TextEncoder().encode(content).length, view: { ...latest.view, original: content } }
        : latest));
      notify(t("editor.saved"), "success");
    } catch (error) {
      notify(errorMessage(error, t("editor.saveError")), "error");
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  const deleteEntry = async (path: string): Promise<void> => {
    if (remove === undefined || !(await confirm({
      title: t("files.deleteTitle"),
      message: t("files.deleteConfirm", { path }),
      confirmLabel: t("files.delete"),
      cancelLabel: t("common.cancel"),
      danger: true,
    }))) return;
    try {
      await remove(path);
      if (!mountedRef.current) return;
      if (fileRef.current !== null && within(fileRef.current.path, path)) {
        fileGenerationRef.current += 1;
        setFile(null);
      }
      setFolder((current) => (within(current, path) ? dirname(path) : current));
      loadDir(dirname(path));
      notify(t("files.deleted"), "success");
    } catch (error) {
      notify(errorMessage(error, t("files.deleteError")), "error");
    }
  };

  const createFolder = async (name: string): Promise<boolean> => {
    if (mkdir === undefined) return false;
    const parent = folder;
    if (source.confirmChanges && !(await confirm({
      title: t("files.newFolder"),
      message: t("files.mkdirConfirm", { path: joinPath(parent, name) }),
      confirmLabel: t("files.create"),
      cancelLabel: t("common.cancel"),
    }))) return false;
    try {
      await mkdir(parent, name);
      if (!mountedRef.current) return true;
      loadDir(parent);
      if (parent !== rootPath) setExpanded((current) => new Set(current).add(parent));
      return true;
    } catch (error) {
      notify(errorMessage(error, t("files.mkdirError")), "error");
      return false;
    }
  };

  const download = (target: OpenFile): void => {
    apiDownload(source.downloadUrl(target.path), target.name).catch((error: unknown) => {
      notify(errorMessage(error, t("projectFiles.downloadError")), "error");
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void save();
    }
  };

  const isMarkup = (name: string): boolean => /\.(md|markdown|html?)$/i.test(name);

  return (
    <div className="th-pfiles-body" onKeyDown={onKeyDown}>
      <nav className="th-pfiles-sidebar" aria-label={treeLabel}>
        {mkdir !== undefined || remove !== undefined ? (
          <FileExplorerToolbar
            folder={folder}
            canCreate={mkdir !== undefined}
            canDelete={remove !== undefined && folder !== rootPath}
            onCreate={createFolder}
            onDelete={() => void deleteEntry(folder)}
          />
        ) : null}
        <ProjectFileTree
          rootPath={rootPath}
          dirs={dirs}
          expanded={expanded}
          focusedPath={focusedPath}
          openPath={file?.path ?? null}
          label={treeLabel}
          onFocusPath={setFocusedPath}
          onToggleDir={toggleDir}
          onOpenFile={(path, entry) => void openFile(path, entry)}
          onRetry={loadDir}
        />
      </nav>
      <section className="th-pfiles-viewer" aria-label={file?.name ?? t("projectFiles.noSelection")}>
        {file === null ? (
          <p className="th-pfiles-empty">{t("projectFiles.noSelection")}</p>
        ) : (
          <>
            <div className="th-pfiles-viewer-head">
              <FileTypeIcon name={file.name} size={15} />
              <span className="th-pfiles-viewer-name" title={file.path}>
                {file.name}
                {dirty ? <span className="th-pfiles-dirty" role="img" aria-label={t("editor.unsaved")}>●</span> : null}
              </span>
              <span className="th-pfiles-viewer-meta">{formatSize(file.size)}</span>
              <div className="th-pfiles-viewer-actions">
                {file.view.state === "text" && isMarkup(file.name) ? (
                  <button type="button" className="th-btn th-btn--ghost" aria-pressed={preview} onClick={() => setPreview((current) => !current)}>
                    {preview ? t("projectFiles.edit") : t("projectFiles.preview")}
                  </button>
                ) : null}
                <button type="button" className="th-btn th-btn--ghost th-pfiles-download" aria-label={t("files.download")} title={t("files.download")} onClick={() => download(file)}>
                  <IconDownload size={20} />
                </button>
                {remove !== undefined ? (
                  <button type="button" className="th-btn th-btn--ghost th-pfiles-download th-pfiles-trash" aria-label={t("files.delete")} title={t("files.delete")} onClick={() => void deleteEntry(file.path)}>
                    <IconTrash size={20} />
                  </button>
                ) : null}
                {file.view.state === "text" && write !== undefined ? (
                  <button type="button" className="th-btn th-btn--primary" disabled={!dirty || saving} onClick={() => void save()}>
                    {saving ? t("editor.saving") : t("editor.save")}
                    {saving ? null : <IconCheck size={13} />}
                  </button>
                ) : null}
              </div>
            </div>
            <FileViewerBody
              key={file.path}
              file={file}
              rawUrl={source.rawUrl(file.path)}
              modelPrefix={source.modelPrefix}
              readOnly={write === undefined}
              preview={preview}
              onChange={setDraft}
              onDownload={() => download(file)}
            />
          </>
        )}
      </section>
      {confirmDialog}
    </div>
  );
}
