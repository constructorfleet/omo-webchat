import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { useT, type Translate } from "../../i18n";
import { useConfirm } from "../../components/ConfirmDialog";
import { IconCheck, IconCopy, IconLink, IconMore } from "../../components/icons";
import { copyToClipboard } from "../../lib/clipboard";
import { findLikelySecrets, type CopySecret } from "./transcriptSecrets";
import {
  DEFAULT_COPY_INCLUDE,
  formatSegments,
  type CopyFormat,
  type CopyInclude,
  type CopyLabels,
  type CopySegment,
} from "./transcriptCopy";

type CopyIncludeState = readonly [CopyInclude, (next: CopyInclude) => void];

const CopyIncludeContext = createContext<CopyIncludeState | null>(null);

export function CopyIncludeProvider({ children }: { readonly children: ReactNode }) {
  const state = useState<CopyInclude>(DEFAULT_COPY_INCLUDE);
  return <CopyIncludeContext.Provider value={state}>{children}</CopyIncludeContext.Provider>;
}

function useCopyInclude(): CopyIncludeState {
  const shared = useContext(CopyIncludeContext);
  const local = useState<CopyInclude>(DEFAULT_COPY_INCLUDE);
  return shared ?? local;
}

export function useCopyLabels(): CopyLabels {
  const { t } = useT();
  return {
    user: t("chat.fromUser"),
    assistant: t("chat.copyRoleAssistant"),
    thinking: t("turnDisplay.thought"),
    input: t("chat.copyToolInput"),
    output: t("chat.copyToolOutput"),
    error: t("chat.copyToolError"),
  };
}

const FULL_INCLUDE: CopyInclude = { thinking: true, tools: true };
const COPIED_MS = 1500;

export interface TranscriptCopyMenuProps {
  /** block: one record, always whole; turn and thread offer the include toggles. */
  readonly kind: "block" | "turn" | "thread";
  readonly copyLabel: string;
  readonly segments: (include: CopyInclude) => readonly CopySegment[];
  /** The element the copy covers: a closest-ancestor selector or a ref. */
  readonly scope: string | RefObject<HTMLElement | null>;
  readonly link?: string | undefined;
  readonly linkLabel?: string | undefined;
  readonly className?: string | undefined;
}

type CopyStatus = "idle" | "copied" | "linked" | "failed" | "empty";

function secretBlockName(secret: CopySecret, t: Translate): string {
  if (secret.kind === "tool") {
    return secret.name !== undefined && secret.name.length > 0 ? secret.name : t("chat.copySecretToolFallback");
  }
  return secret.kind === "thinking" ? t("chat.thinking") : t("chat.copySecretMessageBlock");
}

export function TranscriptCopyMenu({ kind, copyLabel, segments, scope, link, linkLabel, className = "" }: TranscriptCopyMenuProps) {
  const { t } = useT();
  const labels = useCopyLabels();
  const { confirm, dialog: confirmDialog } = useConfirm(t);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [sharedInclude, setSharedInclude] = useCopyInclude();
  const include = kind === "block" ? FULL_INCLUDE : sharedInclude;
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [status, setStatus] = useState<CopyStatus>("idle");
  const active = hovered || focused || menuOpen;

  useEffect(() => {
    if (!active) return undefined;
    const target = typeof scope === "string" ? rootRef.current?.closest<HTMLElement>(scope) : scope.current;
    if (target === null || target === undefined) return undefined;
    target.setAttribute("data-copy-scope", kind);
    target.setAttribute("data-copy-thinking", String(include.thinking));
    target.setAttribute("data-copy-tools", String(include.tools));
    return () => {
      target.removeAttribute("data-copy-scope");
      target.removeAttribute("data-copy-thinking");
      target.removeAttribute("data-copy-tools");
    };
  }, [active, scope, kind, include.thinking, include.tools]);

  useEffect(() => {
    if (status === "idle") return undefined;
    const timer = window.setTimeout(() => setStatus("idle"), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [status]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    rootRef.current?.querySelector<HTMLButtonElement>('[role^="menuitem"]')?.focus();
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      rootRef.current?.querySelector<HTMLButtonElement>(".th-copy-menu-more")?.focus();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const write = async (text: string, html: string | undefined, success: CopyStatus): Promise<void> => {
    try {
      await copyToClipboard(text, html);
      setStatus(success);
    } catch (error: unknown) {
      if (!(error instanceof Error)) throw error;
      setStatus("failed");
    }
  };

  const copy = async (format: CopyFormat): Promise<void> => {
    setMenuOpen(false);
    const copiedSegments = segments(include);
    const payload = formatSegments(copiedSegments, format, labels);
    if (payload.text.length === 0) {
      setStatus("empty");
      return;
    }
    const secrets = findLikelySecrets(copiedSegments);
    if (secrets.length > 0) {
      const blocks = Array.from(new Set(secrets.map((secret) => secretBlockName(secret, t)))).join(", ");
      const ok = await confirm({
        title: t("chat.copySecretTitle"),
        message: t("chat.copySecretMessage", { blocks }),
        confirmLabel: t("chat.copySecretConfirm"),
        cancelLabel: t("chat.copySecretCancel"),
        danger: true,
      });
      if (!ok) return;
    }
    await write(payload.text, payload.html, "copied");
  };

  const copyLink = async (): Promise<void> => {
    if (link === undefined) return;
    await write(new URL(link, window.location.href).href, undefined, "linked");
  };

  const toggle = (key: keyof CopyInclude): void => setSharedInclude({ ...sharedInclude, [key]: !sharedInclude[key] });

  const statusText = status === "copied" ? t("chat.copySuccess")
    : status === "linked" ? t("chat.copyLinkSuccess")
      : status === "failed" ? t("chat.copyFailed")
        : status === "empty" ? t("chat.copyNothing")
          : "";

  return (
    <div
      ref={rootRef}
      className={`th-copy-menu th-copy-menu--${kind}${active ? " th-copy-menu--active" : ""}${className}`}
      role="toolbar"
      aria-label={copyLabel}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <button
        type="button"
        className="th-btn th-btn--ghost th-btn-icon th-copy-menu-copy"
        aria-label={copyLabel}
        title={copyLabel}
        onClick={() => void copy("markdown")}
      >
        {status === "copied" ? <IconCheck size={14} /> : <IconCopy size={14} />}
      </button>
      {link !== undefined && (
        <button
          type="button"
          className="th-btn th-btn--ghost th-btn-icon th-copy-menu-link"
          aria-label={linkLabel ?? t("chat.copyLink")}
          title={linkLabel ?? t("chat.copyLink")}
          onClick={() => void copyLink()}
        >
          {status === "linked" ? <IconCheck size={14} /> : <IconLink size={14} />}
        </button>
      )}
      <button
        type="button"
        className={`th-btn th-btn--ghost th-btn-icon th-copy-menu-more${menuOpen ? " th-btn-icon--on" : ""}`}
        aria-label={t("chat.copyMore")}
        title={t("chat.copyMore")}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuId}
        onClick={() => setMenuOpen((open) => !open)}
      >
        <IconMore size={14} />
      </button>
      <div id={menuId} className="th-copy-menu-popover" role="menu" aria-label={t("chat.copyMore")} hidden={!menuOpen}>
        <button type="button" role="menuitem" className="th-copy-menu-item" onClick={() => void copy("html")}>
          {t("chat.copyAsHtml")}
        </button>
        <button type="button" role="menuitem" className="th-copy-menu-item" onClick={() => void copy("text")}>
          {t("chat.copyAsText")}
        </button>
        {kind !== "block" && (
          <>
            <div className="th-copy-menu-divider" role="separator" />
            <button type="button" role="menuitemcheckbox" aria-checked={include.thinking}
              className="th-copy-menu-item th-copy-menu-toggle" onClick={() => toggle("thinking")}>
              <span className="th-copy-menu-check" aria-hidden="true">{include.thinking && <IconCheck size={12} />}</span>
              {t("chat.copyIncludeThinking")}
            </button>
            <button type="button" role="menuitemcheckbox" aria-checked={include.tools}
              className="th-copy-menu-item th-copy-menu-toggle" onClick={() => toggle("tools")}>
              <span className="th-copy-menu-check" aria-hidden="true">{include.tools && <IconCheck size={12} />}</span>
              {t("chat.copyIncludeTools")}
            </button>
          </>
        )}
      </div>
      {statusText.length > 0 && <span className="th-copy-menu-status" role="status" aria-live="polite">{statusText}</span>}
      {confirmDialog}
    </div>
  );
}
