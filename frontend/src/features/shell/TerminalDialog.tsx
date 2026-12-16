import { useEffect, useRef, useState } from "react";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import type { ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { ModalDialog } from "../../components/ModalDialog";
import { useT } from "../../i18n";
import { connectTerminal } from "../../lib/terminalWs";
import "../../styles/shell.css";

export interface TerminalDialogProps {
  readonly title: string;
  readonly path: string;
  readonly root: boolean;
  readonly onClose: () => void;
}

type ShellStatus = "connecting" | "open" | "closed";

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function terminalTheme(): ITheme {
  return {
    background: cssVar("--th-bg", "#17181b"),
    foreground: cssVar("--th-text", "#ededf0"),
    cursor: cssVar("--th-accent", "#8b7cf6"),
    cursorAccent: cssVar("--th-bg", "#17181b"),
    selectionBackground: cssVar("--th-active", "#34353c"),
  };
}

export function TerminalDialog({ title, path, root, onClose }: TerminalDialogProps) {
  const { t } = useT();
  const hostRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<ShellStatus>("connecting");
  const [session, setSession] = useState(0);
  const titleId = "th-shell-title";

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setStatus("connecting");
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: cssVar("--th-font-mono", "ui-monospace, monospace"),
      fontSize: 13,
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();
    const conn = connectTerminal(path, term.cols, term.rows, {
      onOpen: () => {
        setStatus("open");
        conn.resize(term.cols, term.rows);
        term.focus();
      },
      onData: (bytes) => term.write(bytes),
      onClose: () => setStatus("closed"),
    });
    const input = term.onData((data) => conn.send(data));
    const binary = term.onBinary((data) => conn.send(Uint8Array.from(data, (char) => char.charCodeAt(0))));
    const resize = term.onResize(({ cols, rows }) => conn.resize(cols, rows));
    const observer = new ResizeObserver(() => fit.fit());
    observer.observe(host);
    return () => {
      observer.disconnect();
      input.dispose();
      binary.dispose();
      resize.dispose();
      conn.close();
      term.dispose();
    };
  }, [path, session]);

  return (
    <ModalDialog
      open
      onClose={onClose}
      labelledBy={titleId}
      id="th-shell-dialog"
      closeLabel={t("common.close")}
      variant="media"
    >
      <div className="th-shell">
        <header className="th-shell-header th-dialog-header">
          <h2 id={titleId} className="th-dialog-title">{title}</h2>
          {root ? <span className="th-shell-badge th-shell-badge--root">{t("shell.root")}</span> : null}
          <span className="th-shell-status" role="status">
            {status === "connecting" ? t("shell.connecting") : status === "closed" ? t("shell.closed") : null}
          </span>
          {status === "closed" ? (
            <button type="button" className="th-btn th-btn--ghost" onClick={() => setSession((value) => value + 1)}>
              {t("shell.reconnect")}
            </button>
          ) : null}
        </header>
        <div className="th-shell-screen">
          <div ref={hostRef} className="th-shell-host" data-th-own-keys="" aria-label={t("shell.screenLabel")} />
        </div>
      </div>
    </ModalDialog>
  );
}
