import { useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useT } from "../../i18n";
import { fsRead, fsWrite } from "./terminal";
import { joinPath } from "../../lib/path";
import { IconAlert, IconSave, IconX } from "../../components/icons";
import type { ToastKind } from "../../components/SessionTree";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FileScope } from "./terminal";

export interface FileEditorCloseRequest {
  readonly id: number;
  readonly target: "browser";
}

export interface FileEditorProps {
  readonly path: string;
  readonly name: string;
  readonly wsId?: string;
  readonly scope?: FileScope;
  readonly readOnly?: boolean;
  readonly draft?: { readonly dir: string };
  readonly requestClose?: FileEditorCloseRequest;
  readonly onClose: (target: "editor" | "browser") => void;
  readonly notify: (msg: string, kind?: ToastKind) => void;
  readonly onSaved?: (name: string, path: string) => void;
}

export function FileEditor({ path, name, wsId, scope, readOnly = false, draft, requestClose, onClose, notify, onSaved }: FileEditorProps) {
  const { t } = useT();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const [content, setContent] = useState<string | null>(null);
  const [original, setOriginal] = useState("");
  const [draftName, setDraftName] = useState("");
  const [mode, setMode] = useState<"edit" | "preview">(readOnly ? "preview" : "edit");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (draft !== undefined) {
      setContent("");
      setOriginal("");
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    setContent(null);
    fsRead(path, wsId, scope)
      .then((res) => {
        if (cancelled) return;
        setContent(res.content);
        setOriginal(res.content);
        textareaRef.current?.focus();
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : t("editor.loadError"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [path, t, wsId, scope]);

  const dirty = content !== null && (draft !== undefined || content !== original);

  const save = useCallback(async (): Promise<void> => {
    if (readOnly || content === null || savingRef.current || !dirty) return;
    const leaf = draft !== undefined ? draftName.trim() : name;
    if (leaf === "" || leaf.includes("/")) {
      notify(t("editor.nameRequired"), "error");
      return;
    }
    const targetPath = draft !== undefined ? joinPath(draft.dir, leaf) : path;
    savingRef.current = true;
    setSaving(true);
    try {
      await fsWrite(targetPath, content, {
        ...(wsId !== undefined ? { wsId } : {}),
        ...(scope !== undefined ? { scope } : {}),
      });
      setOriginal(content);
      notify(t("editor.saved"), "success");
      if (draft !== undefined) onSaved?.(leaf, targetPath);
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : t("editor.saveError"), "error");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [draft, draftName, name, onSaved, path, content, dirty, notify, readOnly, scope, t, wsId]);

  const handleClose = useCallback(async (target: "editor" | "browser" = "editor"): Promise<void> => {
    if (dirty) {
      const ok = await confirm({
        title: t("editor.unsaved"),
        message: t("editor.discardConfirm"),
        confirmLabel: t("editor.discard"),
        danger: true,
      });
      if (!ok) return;
    }
    onClose(target);
  }, [dirty, onClose, t, confirm]);

  // Each close request is handled exactly once, keyed by id. handleClose is
  // read through a ref so dirty/save churn never re-runs the effect and never
  // replays a cancelled (or already settled) browser close.
  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;
  const handledCloseIdsRef = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (!requestClose) return;
    if (handledCloseIdsRef.current.has(requestClose.id)) return;
    handledCloseIdsRef.current.add(requestClose.id);
    void handleCloseRef.current(requestClose.target);
  }, [requestClose]);

  const onKeyDown = (ev: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (readOnly) return;
    if ((ev.metaKey || ev.ctrlKey) && (ev.key === "s" || ev.key === "Enter")) {
      ev.preventDefault();
      void save();
    }
  };

  return (
    <div
      className="th-editor"
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        void handleClose();
      }}
    >
      <div className="th-editor-head">
        {draft !== undefined ? (
          <input
            className="th-input th-editor-name-input"
            value={draftName}
            placeholder={t("editor.namePlaceholder")}
            aria-label={t("editor.namePlaceholder")}
            onChange={(ev) => setDraftName(ev.target.value)}
            spellCheck={false}
          />
        ) : (
          <span className="th-editor-name" title={path}>
            {name}
            {dirty && (
              <span className="th-editor-dirty" role="img" aria-label={t("editor.unsaved")}>
                ●
              </span>
            )}
          </span>
        )}
        <div className="th-editor-seg" role="radiogroup" aria-label={t("editor.viewMode")}>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "edit"}
            disabled={readOnly}
            className="th-editor-seg-option"
            onClick={() => setMode("edit")}
          >
            {t("editor.edit")}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "preview"}
            className="th-editor-seg-option"
            onClick={() => setMode("preview")}
          >
            {t("editor.preview")}
          </button>
        </div>
        {readOnly || mode !== "edit" ? null : (
          <button
            type="button"
            className="th-btn th-btn--primary th-editor-save"
            onClick={() => void save()}
            disabled={!dirty || saving}
            aria-label={t("editor.save")}
            title={t("editor.save")}
          >
            {saving ? <span className="th-editor-saving" role="img" aria-label={t("editor.saving")}>●</span> : <IconSave size={14} />}
          </button>
        )}
        <button type="button" className="th-btn-icon" title={t("editor.close")} onClick={() => void handleClose()}>
          <IconX size={14} />
        </button>
      </div>

      {error.length > 0 ? (
        <div className="th-editor-status">
          <span className="th-alert th-alert--error" role="alert">
            <IconAlert size={15} />
            <span>{error}</span>
          </span>
          <button type="button" className="th-btn th-btn--ghost" onClick={() => void handleClose()}>
            {t("editor.close")}
          </button>
        </div>
      ) : loading || content === null ? (
        <div className="th-editor-status">{t("wizard.loading")}</div>
      ) : (
        mode === "edit" ? (
          <textarea
            ref={textareaRef}
            className="th-editor-area"
            value={content}
            readOnly={readOnly}
            onChange={(ev) => {
              if (!readOnly) setContent(ev.target.value);
            }}
            onKeyDown={onKeyDown}
            spellCheck={false}
            wrap="off"
            aria-label={draft !== undefined ? t("editor.namePlaceholder") : name}
          />
        ) : (
          <pre className="th-editor-area th-editor-preview" aria-label={name}>{content}</pre>
        )
      )}
      {confirmDialog}
    </div>
  );
}
