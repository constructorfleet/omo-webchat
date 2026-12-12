import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { useT } from "../../i18n";
import { fsDelete, fsList, uploadFiles, type FileScope, type FsList } from "./terminal";
import { joinPath } from "../../lib/path";
import { FileEditor, type FileEditorCloseRequest } from "./FileEditor";
import { FileBrowserHeader } from "./FileBrowserHeader";
import { FileTree } from "./FileTree";
import { FileDiff } from "./FileDiff";
import { IconAlert, IconUpload } from "../../components/icons";
import { useConfirm } from "../../components/ConfirmDialog";
import type { ToastKind } from "../../components/SessionTree";

export interface FileBrowserProps {
  readonly path: string;
  readonly wsId: string;
  readonly tmId: string;
  readonly scope?: FileScope;
  readonly readOnly?: boolean;
  readonly onClose: () => void;
  readonly notify: (msg: string, kind?: ToastKind) => void;
  readonly width: number;
  readonly onWidthChange: (px: number) => void;
}

export function FileBrowser({ path, wsId, tmId, scope, readOnly = false, onClose, notify, width, onWidthChange }: FileBrowserProps) {
  const { t, lang } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const FILES_PANEL_MIN = 240;
  const FILES_PANEL_MAX = 720;
  const FILES_PANEL_KEY_STEP = 24;
  const [data, setData] = useState<FsList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const uploadingRef = useRef(false);
  const browserRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const uploadDirRef = useRef<string | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [tick, setTick] = useState(0);
  const activeRequestRef = useRef(0);
  const restoreFilePathRef = useRef<string | null>(null);
  const [closeRequest, setCloseRequest] = useState<FileEditorCloseRequest>();
  const [editing, setEditing] = useState<{ readonly name: string; readonly path: string; readonly draft?: boolean } | null>(null);
  const [showDiff, setShowDiff] = useState(false);

  useEffect(() => {
    restoreFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    return () => restoreFocusRef.current?.focus();
  }, []);

  useEffect(() => {
    let cancelled = false;
    activeRequestRef.current = tick;
    setLoading(true);
    setError("");
    fsList(path, wsId, scope)
      .then((res) => {
        if (!cancelled && activeRequestRef.current === tick) setData(res);
      })
      .catch((err: unknown) => {
        if (!cancelled && activeRequestRef.current === tick) setError(err instanceof Error ? err.message : t("files.error"));
      })
      .finally(() => {
        if (!cancelled && activeRequestRef.current === tick) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, scope, tick, t, wsId]);

  const upload = useCallback(
    async (files: readonly File[], dir?: string): Promise<void> => {
      if (readOnly || files.length === 0 || uploadingRef.current) return;
      uploadingRef.current = true;
      setUploading(true);
      try {
        await uploadFiles(wsId, tmId, files, dir);
        notify(t("toast.uploaded", { n: files.length }), "success");
        setTick((n) => n + 1);
      } catch (err: unknown) {
        notify(err instanceof Error ? err.message : t("toast.uploadFailed"), "error");
      } finally {
        uploadingRef.current = false;
        setUploading(false);
        setDragOver(false);
      }
    },
    [wsId, tmId, notify, readOnly, t],
  );

  const onChooseFiles = (ev: ChangeEvent<HTMLInputElement>): void => {
    const input = ev.currentTarget;
    void upload(Array.from(input.files ?? [])).finally(() => {
      input.value = "";
    });
  };

  const chooseForFolder = (dir: string): void => {
    uploadDirRef.current = dir;
    folderInputRef.current?.click();
  };

  const onChooseFolderFiles = (ev: ChangeEvent<HTMLInputElement>): void => {
    const input = ev.currentTarget;
    void upload(Array.from(input.files ?? []), uploadDirRef.current ?? undefined).finally(() => {
      input.value = "";
      uploadDirRef.current = null;
    });
  };

  const onDrop = (ev: DragEvent<HTMLDivElement>): void => {
    ev.preventDefault();
    if (readOnly) return;
    void upload(Array.from(ev.dataTransfer.files));
  };

  const openFile = useCallback((name: string, dir: string): void => {
    const filePath = joinPath(dir, name);
    restoreFilePathRef.current = filePath;
    setCloseRequest(undefined);
    setEditing({ name, path: filePath });
  }, []);

  const startNewFile = useCallback((dir: string): void => {
    setCloseRequest(undefined);
    setEditing({ name: "", path: dir, draft: true });
  }, []);

  const deleteFile = useCallback(async (name: string, dir: string): Promise<void> => {
    if (readOnly) return;
    const filePath = joinPath(dir, name);
    const ok = await confirm({
      title: t("files.deleteTitle", { name }),
      message: t("files.deleteMessage", { name }),
      confirmLabel: t("files.deleteAction"),
      cancelLabel: t("common.cancel"),
      danger: true,
    });
    if (!ok) return;
    try {
      await fsDelete(filePath, wsId, scope);
      notify(t("files.deleted", { name }), "success");
      setTick((n) => n + 1);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : t("files.deleteFailed"), "error");
    }
  }, [confirm, notify, readOnly, scope, t, wsId]);

  useEffect(() => {
    if (editing || !restoreFilePathRef.current) return;
    const row = Array.from(browserRef.current?.querySelectorAll<HTMLButtonElement>("[data-file-path]") ?? [])
      .find((button) => button.dataset["filePath"] === restoreFilePathRef.current);
    (row ?? closeButtonRef.current)?.focus();
    restoreFilePathRef.current = null;
  }, [editing]);

  const requestBrowserClose = (): void => {
    if (!editing) {
      onClose();
      return;
    }
    setCloseRequest((request) => ({ id: (request?.id ?? 0) + 1, target: "browser" }));
  };

  const startResize = (ev: React.PointerEvent<HTMLDivElement>): void => {
    ev.preventDefault();
    const aside = browserRef.current;
    if (!aside) return;
    const right = aside.getBoundingClientRect().right;
    const move = (e: PointerEvent): void => {
      onWidthChange(Math.min(FILES_PANEL_MAX, Math.max(FILES_PANEL_MIN, Math.round(right - e.clientX))));
    };
    const up = (): void => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
  };

  const onKeyResize = (ev: React.KeyboardEvent<HTMLDivElement>): void => {
    if (ev.key === "ArrowLeft") { ev.preventDefault(); onWidthChange(Math.min(FILES_PANEL_MAX, width + FILES_PANEL_KEY_STEP)); }
    else if (ev.key === "ArrowRight") { ev.preventDefault(); onWidthChange(Math.max(FILES_PANEL_MIN, width - FILES_PANEL_KEY_STEP)); }
  };

  const locale = lang === "ko" ? "ko-KR" : "en-US";
  const currentPath = data?.path ?? path;

  return (
    <aside
      ref={browserRef}
      className={`th-files${dragOver ? " th-files--drag" : ""}${expanded ? " th-files--expanded" : ""}`}
      style={{ "--th-files-width": `${width}px` } as React.CSSProperties}
      onDragOver={(ev) => {
        ev.preventDefault();
        if (readOnly) return;
        setDragOver(true);
      }}
      onDragLeave={(ev) => {
        if (ev.target === ev.currentTarget) setDragOver(false);
      }}
      onDrop={onDrop}
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        requestBrowserClose();
      }}
      aria-label={t("files.title")}
    >
      <div
        className="th-files-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label={t("files.resize")}
        aria-valuenow={width}
        aria-valuemin={FILES_PANEL_MIN}
        aria-valuemax={FILES_PANEL_MAX}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={onKeyResize}
      />
      <FileBrowserHeader
        path={currentPath}
        {...(scope ? { scope } : {})}
        closeButtonRef={closeButtonRef}
        onClose={requestBrowserClose}
        onOpenDiff={() => setShowDiff(true)}
        expanded={expanded}
        onToggleExpand={() => setExpanded((open) => !open)}
      />
      {editing ? (
        <FileEditor
          path={editing.path}
          name={editing.name}
          wsId={wsId}
          {...(scope ? { scope } : {})}
          readOnly={readOnly}
          {...(editing.draft === true ? { draft: { dir: editing.path } } : {})}
          {...(closeRequest ? { requestClose: closeRequest } : {})}
          onClose={(target) => {
            if (target === "browser") onClose();
            else setEditing(null);
          }}
          notify={notify}
          onSaved={(name, filePath) => {
            restoreFilePathRef.current = filePath;
            setEditing({ name, path: filePath });
            setTick((n) => n + 1);
          }}
        />
      ) : (
        <>
          {readOnly ? null : (
            <div
              className={`th-files-drop${uploading ? " th-files-drop--busy" : ""}`}
              aria-busy={uploading}
            >
              <IconUpload size={15} />
              <span>{uploading ? t("files.uploading") : t("files.uploadHint")}</span>
              <button
                type="button"
                className="th-btn th-btn--ghost th-files-choose"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
              >
                {t("files.choose")}
              </button>
              <input
                ref={fileInputRef}
                className="th-files-input"
                type="file"
                multiple
                tabIndex={-1}
                aria-hidden="true"
                onChange={onChooseFiles}
              />
            </div>
          )}
          {readOnly ? null : (
            <input
              ref={folderInputRef}
              className="th-files-input"
              type="file"
              multiple
              tabIndex={-1}
              aria-hidden="true"
              onChange={onChooseFolderFiles}
            />
          )}

          {error.length > 0 ? (
            <div className="th-files-status">
              <span className="th-alert th-alert--error" role="alert">
                <IconAlert size={15} />
                <span>{error}</span>
              </span>
              <button
                type="button"
                className="th-btn th-btn--ghost"
                onClick={() => setTick((n) => n + 1)}
              >
                {t("files.retry")}
              </button>
            </div>
          ) : loading || !data ? (
            <div className="th-files-status">{t("wizard.loading")}</div>
          ) : data.entries.length === 0 ? (
            <div className="th-files-status">{t("files.empty")}</div>
          ) : (
            <FileTree
              entries={data.entries}
              path={data.path}
              wsId={wsId}
              {...(scope ? { scope } : {})}
              locale={locale}
              onOpenFile={openFile}
              {...(readOnly ? { readOnly } : {})}
              {...(readOnly ? {} : { onNewFile: startNewFile })}
              {...(readOnly ? {} : { onDeleteFile: (name: string, dir: string) => void deleteFile(name, dir) })}
              {...(readOnly ? {} : { onUploadTo: chooseForFolder })}
            />
          )}
          {showDiff ? (
            scope ? <FileDiff scope={scope} onClose={() => setShowDiff(false)} /> : null
          ) : null}
        </>
      )}
      {confirmDialog}
    </aside>
  );
}
