import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useConfirm } from "../../components/ConfirmDialog";
import { IconAlert, IconCheck, IconDownload } from "../../components/icons";
import { ModalDialog } from "../../components/ModalDialog";
import type { ToastKind } from "../../components/SessionTree";
import { useT } from "../../i18n";
import type { Translate } from "../../i18n";
import { ApiError, apiDownload } from "../../lib/api";
import { downloadUrl, fsList, fsRead, fsWrite } from "../terminal/terminal";
import type { FsEntry } from "../terminal/terminal";
import type { Workspace } from "../workspace/workspace";
import { fileKindOf } from "./fileKinds";
import type { FileKind } from "./fileKinds";
import { FileTypeIcon } from "./fileIcons";
import { rawFileUrl } from "./projectFiles";
import { ProjectFileTree } from "./ProjectFileTree";
import type { DirState } from "./ProjectFileTree";
import "../../styles/project-files.css";

// allow: SIZE_OK — Keeps the tree, async file generations, editor save/discard lifecycle, and preview state in one dialog owner.
// Monaco is large; load it only when a text file opens.
const ProjectFileEditor = lazy(async () => ({ default: (await import("./ProjectFileEditor")).ProjectFileEditor }));

export interface ProjectFilesDialogProps {
  readonly workspace: Workspace;
  readonly readOnly: boolean;
  readonly onClose: () => void;
  readonly notify: (msg: string, kind?: ToastKind) => void;
}

type FileView =
  | { readonly state: "loading" }
  | { readonly state: "text"; readonly language: string; readonly original: string; readonly draft: string }
  | { readonly state: "media"; readonly kind: "image" | "video" | "audio" }
  | { readonly state: "binary" }
  | { readonly state: "tooLarge" }
  | { readonly state: "error"; readonly message: string };

interface OpenFile {
  readonly path: string;
  readonly name: string;
  readonly size: number;
  readonly view: FileView;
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

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function isDirty(file: OpenFile | null): boolean {
  return file?.view.state === "text" && file.view.draft !== file.view.original;
}

export function ProjectFilesDialog({ workspace, readOnly, onClose, notify }: ProjectFilesDialogProps) {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const wsId = workspace.id;
  const [rootPath, setRootPath] = useState(workspace.path);
  const [dirs, setDirs] = useState<Readonly<Record<string, DirState>>>({});
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const [file, setFile] = useState<OpenFile | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const mountedRef = useRef(true);
  const fileGenerationRef = useRef(0);
  const savingRef = useRef(false);
  const fileRef = useRef(file);
  fileRef.current = file;
  const titleId = "th-pfiles-title";
  const dirty = isDirty(file);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadDir = useCallback((path: string): void => {
    setDirs((current) => ({ ...current, [path]: { status: "loading" } }));
    fsList(path, wsId).then(
      (list) => {
        if (!mountedRef.current) return;
        setDirs((current) => ({ ...current, [list.path]: { status: "loaded", entries: list.entries }, [path]: { status: "loaded", entries: list.entries } }));
      },
      (error: unknown) => {
        if (!mountedRef.current) return;
        setDirs((current) => ({ ...current, [path]: { status: "error", message: errorMessage(error, t("files.error")) } }));
      },
    );
  }, [t, wsId]);

  useEffect(() => {
    const projectPath = workspace.path;
    setRootPath(projectPath);
    setDirs({ [projectPath]: { status: "loading" } });
    setExpanded(new Set());
    fsList(projectPath, wsId).then(
      (list) => {
        if (!mountedRef.current) return;
        // The server answers with the symlink-resolved path; children join onto it.
        setRootPath(list.path);
        setDirs({ [list.path]: { status: "loaded", entries: list.entries } });
      },
      (error: unknown) => {
        if (!mountedRef.current) return;
        setDirs({ [projectPath]: { status: "error", message: errorMessage(error, t("files.error")) } });
      },
    );
  }, [t, workspace.path, wsId]);

  const toggleDir = (path: string, expand: boolean): void => {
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
    setPreview(false);
    setFile({ path, name: entry.name, size: entry.size, view: initialView(kind) });
    if (kind.kind !== "text" && kind.kind !== "probe") return;
    const language = kind.kind === "text" ? kind.language : "plaintext";
    try {
      const read = await fsRead(path, wsId);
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
    if (readOnly || savingRef.current || current === null || current.view.state !== "text" || !isDirty(current)) return;
    const { path } = current;
    const content = current.view.draft;
    savingRef.current = true;
    setSaving(true);
    try {
      await fsWrite(path, content, { wsId });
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

  const close = async (): Promise<void> => {
    if (savingRef.current || !(await confirmDiscard())) return;
    onClose();
  };

  const download = (target: OpenFile): void => {
    apiDownload(downloadUrl(target.path, wsId), target.name).catch((error: unknown) => {
      notify(errorMessage(error, t("projectFiles.downloadError")), "error");
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      void save();
    }
  };

  return (
    <>
      <ModalDialog
        open
        onClose={() => void close()}
        labelledBy={titleId}
        id="th-pfiles-dialog"
        closeLabel={t("common.close")}
        variant="media"
      >
        <div className="th-pfiles" onKeyDown={onKeyDown}>
          <header className="th-pfiles-header">
            <h2 id={titleId}>{t("projectFiles.title", { project: workspace.name })}</h2>
            {readOnly ? <span className="th-pfiles-badge">{t("projectFiles.readOnly")}</span> : null}
          </header>
          <div className="th-pfiles-body">
            <nav className="th-pfiles-sidebar" aria-label={t("projectFiles.treeLabel")}>
              <ProjectFileTree
                rootPath={rootPath}
                dirs={dirs}
                expanded={expanded}
                focusedPath={focusedPath}
                openPath={file?.path ?? null}
                label={t("projectFiles.treeLabel")}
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
                      {dirty ? (
                        <span className="th-pfiles-dirty" role="img" aria-label={t("editor.unsaved")}>●</span>
                      ) : null}
                    </span>
                    <span className="th-pfiles-viewer-meta">{formatSize(file.size)}</span>
                    <div className="th-pfiles-viewer-actions">
                      {file.view.state === "text" && (file.name.toLowerCase().endsWith(".md") || file.name.toLowerCase().endsWith(".markdown") || file.name.toLowerCase().endsWith(".html") || file.name.toLowerCase().endsWith(".htm")) ? (
                        <button type="button" className="th-btn th-btn--ghost" aria-pressed={preview} onClick={() => setPreview((current) => !current)}>
                          {preview ? t("projectFiles.edit") : t("projectFiles.preview")}
                        </button>
                      ) : null}
                      <button type="button" className="th-btn th-btn--ghost th-pfiles-download" aria-label={t("files.download")} title={t("files.download")} onClick={() => download(file)}>
                        <IconDownload size={13} />
                      </button>
                      {file.view.state === "text" && !readOnly ? (
                        <button
                          type="button"
                          className="th-btn th-btn--primary"
                          disabled={!dirty || saving}
                          onClick={() => void save()}
                        >
                          {saving ? t("editor.saving") : t("editor.save")}
                          {saving ? null : <IconCheck size={13} />}
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <FileViewerBody
                    key={file.path}
                    file={file}
                    wsId={wsId}
                    readOnly={readOnly}
                    preview={preview}
                    onChange={setDraft}
                    onDownload={() => download(file)}
                  />
                </>
              )}
            </section>
          </div>
        </div>
      </ModalDialog>
      {confirmDialog}
    </>
  );
}

interface FileViewerBodyProps {
  readonly file: OpenFile;
  readonly wsId: string;
  readonly readOnly: boolean;
  readonly preview: boolean;
  readonly onChange: (draft: string) => void;
  readonly onDownload: () => void;
}

function FileViewerBody({ file, wsId, readOnly, preview, onChange, onDownload }: FileViewerBodyProps) {
  const { t } = useT();
  const [mediaFailed, setMediaFailed] = useState(false);
  const { view } = file;
  const notice = (message: string) => (
    <div className="th-pfiles-notice">
      <FileTypeIcon name={file.name} size={32} />
      <p>{message}</p>
      <button type="button" className="th-btn th-btn--primary" onClick={onDownload}>
        <IconDownload size={13} />
        {t("files.download")}
      </button>
    </div>
  );

  switch (view.state) {
    case "loading":
      return <p className="th-pfiles-empty" role="status">{t("projectFiles.loading")}</p>;
    case "error":
      return (
        <div className="th-pfiles-notice">
          <span className="th-alert th-alert--error" role="alert">
            <IconAlert size={15} />
            <span>{view.message}</span>
          </span>
        </div>
      );
    case "binary":
      return notice(t("projectFiles.binary"));
    case "tooLarge":
      return notice(t("projectFiles.tooLarge"));
    case "media": {
      if (mediaFailed) return notice(t("projectFiles.mediaError"));
      const src = rawFileUrl(wsId, file.path);
      if (view.kind === "image") {
        // <img> never runs SVG script; inlining the markup would.
        return (
          <div className="th-pfiles-media th-pfiles-media--image">
            <img src={src} alt={file.name} onError={() => setMediaFailed(true)} />
          </div>
        );
      }
      if (view.kind === "video") {
        return (
          <div className="th-pfiles-media">
            <video src={src} controls preload="metadata" aria-label={file.name} onError={() => setMediaFailed(true)} />
          </div>
        );
      }
      return (
        <div className="th-pfiles-media">
          <audio src={src} controls preload="metadata" aria-label={file.name} onError={() => setMediaFailed(true)} />
        </div>
      );
    }
    case "text":
      if (preview && (file.name.toLowerCase().endsWith(".md") || file.name.toLowerCase().endsWith(".markdown"))) {
        return <article className="th-pfiles-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]}>{view.draft}</ReactMarkdown></article>;
      }
      if (preview && (file.name.toLowerCase().endsWith(".html") || file.name.toLowerCase().endsWith(".htm"))) {
        return <iframe className="th-pfiles-html-preview" title={file.name} sandbox="" srcDoc={view.draft} />;
      }
      return (
        <div className="th-pfiles-editor" data-th-own-keys="">
          <Suspense fallback={<p className="th-pfiles-empty" role="status">{t("omoConfig.loadingEditor")}</p>}>
            <ProjectFileEditor
              modelPath={`project-files/${wsId}${file.path.startsWith("/") ? "" : "/"}${file.path}`}
              language={view.language}
              value={view.draft}
              readOnly={readOnly}
              ariaLabel={file.name}
              onChange={onChange}
            />
          </Suspense>
        </div>
      );
  }
}
