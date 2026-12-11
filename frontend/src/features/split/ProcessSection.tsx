import { useEffect, useState } from "react";
import type { Translate } from "../../i18n";
import { useConfirm } from "../../components/ConfirmDialog";
import { IconPower } from "../../components/icons";
import type { ToastKind } from "../../components/SessionTree";
import { isProcessActive, type ChatProcess, type ProcessKind, type ProcessOutput, type ProcessOwner } from "./processParse";
import type { ChatProcesses } from "./useChatProcesses";

export interface ProcessSectionProps {
  readonly processes: ChatProcesses;
  readonly taskLabels: ReadonlyMap<string, string>;
  readonly canTerminate: boolean;
  readonly notify: (message: string, kind?: ToastKind) => void;
  readonly t: Translate;
  readonly scopeTaskId?: string;
}

type KindFilter = "all" | ProcessKind;
const FILTERS: readonly KindFilter[] = ["all", "monitor", "terminal", "shell"];

export function elapsedText(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

function processElapsed(process: ChatProcess, nowMs: number): string | null {
  if (process.startedAtMs === undefined) return null;
  return elapsedText((isProcessActive(process) ? nowMs : process.endedAtMs ?? nowMs) - process.startedAtMs);
}

export function ProcessSection({ processes, taskLabels, canTerminate, notify, t, scopeTaskId }: ProcessSectionProps) {
  const { confirm, dialog } = useConfirm(t);
  const [filter, setFilter] = useState<KindFilter>("all");
  const [nowMs, setNowMs] = useState(Date.now);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [outputs, setOutputs] = useState<Readonly<Record<string, ProcessOutput | "loading" | "error">>>({});
  const { snapshot, runningCount } = processes;

  useEffect(() => {
    if (runningCount === 0) return undefined;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [runningCount]);

  if (processes.status === "error") {
    return (
      <p className="th-activity-empty" role="alert">
        <button type="button" className="th-activity-view-btn" data-processes-retry onClick={processes.retry}>{t("common.retry")}</button>
      </p>
    );
  }
  if (!processes.available) return <p className="th-activity-empty" data-processes-unavailable>{t("processes.unavailable")}</p>;
  if (snapshot === null) return <p className="th-activity-empty" role="status">{t("chat.loading")}</p>;

  const scope = snapshot.owners.find((owner) => owner.taskId === scopeTaskId);
  const scopedOwners = scopeTaskId === undefined ? snapshot.owners
    : snapshot.owners.filter((owner) => scope !== undefined && (owner.sessionId === scope.sessionId || owner.parentSessionId === scope.sessionId));
  const all = scopedOwners.flatMap((owner) => owner.processes);
  if (all.length === 0) {
    return <p className="th-activity-empty">{t(processes.live ? "processes.empty" : "processes.notLive")}</p>;
  }
  const countOf = (kind: KindFilter): number => kind === "all" ? all.length : all.filter((process) => process.kind === kind).length;
  const owners = scopedOwners
    .map((owner) => ({ owner, shown: owner.processes.filter((process) => filter === "all" || process.kind === filter) }))
    .filter(({ shown }) => shown.length > 0);

  const ownerLabel = (owner: ProcessOwner): string => {
    if (owner.depth === 0) return t("run.thisChat");
    const label = owner.taskId === undefined ? undefined : taskLabels.get(owner.taskId);
    return label ?? t("processes.task", { id: owner.taskId ?? owner.sessionId.slice(0, 8) });
  };

  const terminate = async (owner: ProcessOwner, process?: ChatProcess): Promise<void> => {
    const running = owner.processes.filter((each) => each.status === "running").length;
    const ok = await confirm(process === undefined
      ? { title: t("processes.terminateAllTitle"), message: t("processes.terminateAllMessage", { count: running, owner: ownerLabel(owner) }), confirmLabel: t("processes.terminateAll"), danger: true }
      : { title: t("processes.terminateTitle"), message: t("processes.terminateMessage", { command: process.command }), confirmLabel: t("processes.terminate"), danger: true });
    if (!ok) return;
    try {
      await processes.terminate(owner.sessionId, process?.id);
      notify(t("processes.terminated"), "info");
    } catch (error: unknown) {
      if (!(error instanceof Error)) throw error;
      notify(t("processes.terminateFailed"), "error");
    }
  };

  const loadOutput = (owner: ProcessOwner, process: ChatProcess): void => {
    const key = `${owner.sessionId}/${process.id}`;
    setOutputs((current) => ({ ...current, [key]: "loading" }));
    processes.peek(owner.sessionId, process.id).then((output) => {
      setOutputs((current) => ({ ...current, [key]: output ?? "error" }));
    }).catch((error: unknown) => {
      if (!(error instanceof Error)) throw error;
      setOutputs((current) => ({ ...current, [key]: "error" }));
    });
  };

  return (
    <div className="th-processes" data-processes>
      <div className="th-processes-filters" role="group" aria-label={t("processes.filter")}>
        {FILTERS.map((kind) => (
          <button
            key={kind}
            type="button"
            className={`th-processes-filter${filter === kind ? " th-processes-filter--on" : ""}`}
            aria-pressed={filter === kind}
            data-processes-filter={kind}
            onClick={() => setFilter(kind)}
          >
            {t(`processes.filter.${kind}`)} <span className="th-processes-filter-count">{countOf(kind)}</span>
          </button>
        ))}
      </div>
      {owners.map(({ owner, shown }) => {
        const running = owner.processes.filter((process) => process.status === "running").length;
        return (
          <section
            key={owner.sessionId}
            className="th-processes-owner"
            data-process-depth={Math.min(owner.depth, 3)}
            data-process-owner={owner.sessionId}
          >
            <header className="th-processes-owner-head">
              <span className="th-processes-owner-name">{ownerLabel(owner)}</span>
              <span className="th-processes-owner-count">{t("processes.runningCount", { count: running })}</span>
              {canTerminate && running > 0 ? (
                <button type="button" className="th-processes-kill-all" data-process-terminate-all onClick={() => void terminate(owner)}>
                  {t("processes.terminateAll")}
                </button>
              ) : null}
            </header>
            <ul className="th-processes-list">
              {shown.map((process) => {
                const key = `${owner.sessionId}/${process.id}`;
                const open = expanded === key;
                const output = outputs[key];
                const elapsed = processElapsed(process, nowMs);
                return (
                  <li key={process.id} className="th-process" data-process={process.id} data-process-status={process.status}>
                    <div className="th-process-row">
                      <button
                        type="button"
                        className="th-process-main"
                        aria-expanded={open}
                        title={process.command}
                        onClick={() => {
                          setExpanded(open ? null : key);
                          if (!open && process.status === "running") loadOutput(owner, process);
                        }}
                      >
                        <span className={`th-process-kind th-process-kind--${process.kind}`}>{t(`processes.kind.${process.kind}`)}</span>
                        <span className="th-process-command">{process.command}</span>
                        <span className="th-process-meta">
                          <span className={`th-process-status th-process-status--${process.status}`}>{t(`processes.status.${process.status}`)}</span>
                          {process.exitCode !== undefined ? <span>{t("processes.exitCode", { code: process.exitCode })}</span> : null}
                          {process.paused ? <span>{t("processes.paused")}</span> : null}
                          {elapsed !== null ? <span className="th-process-elapsed">{elapsed}</span> : null}
                        </span>
                      </button>
                      {canTerminate && process.status === "running" ? (
                        <button
                          type="button"
                          className="th-btn-icon th-process-kill"
                          title={t("processes.terminate")}
                          aria-label={t("processes.terminateNamed", { command: process.command })}
                          data-process-terminate={process.id}
                          onClick={() => void terminate(owner, process)}
                        >
                          <IconPower size={14} />
                        </button>
                      ) : null}
                    </div>
                    {open ? (
                      <div className="th-process-detail">
                        {process.description !== undefined && process.description !== process.command
                          ? <p className="th-process-description">{process.description}</p>
                          : null}
                        {process.status !== "running" ? null : output === "loading" || output === undefined ? (
                          <p className="th-activity-empty" role="status">{t("chat.loading")}</p>
                        ) : output === "error" ? (
                          <p className="th-activity-empty" role="alert">{t("processes.outputFailed")}</p>
                        ) : (
                          <pre className="th-process-output" data-process-output>{output.output || t("processes.noOutput")}</pre>
                        )}
                        {process.status === "running" ? (
                          <button type="button" className="th-activity-view-btn" data-process-refresh onClick={() => loadOutput(owner, process)}>
                            {t("processes.refreshOutput")}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      {dialog}
    </div>
  );
}
