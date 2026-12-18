import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ModalDialog } from "../../components/ModalDialog";
import type { Translate } from "../../i18n";
import { CompleteDagSection } from "./activityCompleteDag";
import { DagPager, DagSection, type DagNodeMotion } from "./activityShelfDag";
import type { DagView } from "./activityShelfModel";
import type { DagScope } from "./runSidebarModel";
import type { ActivityDagRun, ActivityState } from "./activityTypes";
import { useCompleteDag, type DagSource } from "./useCompleteDag";

interface RunSidebarDagProps {
  readonly activities: ActivityState;
  readonly dagSource?: DagSource;
  readonly dags: readonly ActivityDagRun[];
  readonly dagChip: string | null;
  readonly previewGraph: boolean;
  readonly scope?: DagScope;
  readonly expandSignal?: number;
  readonly t: Translate;
}

export function RunSidebarDag({
  activities,
  dagSource,
  dags,
  dagChip,
  previewGraph,
  scope,
  expandSignal = 0,
  t,
}: RunSidebarDagProps) {
  const [view, setView] = useState<DagView>("graph");
  const [expanded, setExpanded] = useState(false);
  const [selectedLiveRunId, setSelectedLiveRunId] = useState<string | null>(null);
  const [motionEpoch, setMotionEpoch] = useState(0);
  const nodeHistory = useRef<Map<string, DagNodeMotion>>(new Map<string, DagNodeMotion>());
  const panelId = useId();
  const dialogTitleId = useId();
  const completeDag = useCompleteDag(dagSource, expanded, activities);

  useEffect(() => {
    if (expandSignal > 0) setExpanded(true);
  }, [expandSignal]);

  const onNodeMotionEnd = useCallback((key: string): void => {
    const motion = nodeHistory.current.get(key);
    if (motion === undefined || (!motion.entering && !motion.settling)) return;
    nodeHistory.current.set(key, { ...motion, entering: false, settling: false });
    setMotionEpoch((epoch) => epoch + 1);
  }, []);

  const consumeGraphMotion = (): void => {
    for (const [key, motion] of nodeHistory.current) {
      if (motion.entering || motion.settling) onNodeMotionEnd(key);
    }
  };
  const changeView = (next: DagView): void => {
    if (next !== view) consumeGraphMotion();
    setView(next);
  };
  const setDialogOpen = (next: boolean): void => {
    consumeGraphMotion();
    setExpanded(next);
  };

  const graphVisible = view === "graph" && (previewGraph || expanded);
  if (!graphVisible) {
    for (const run of dags) {
      for (const node of run.nodes) {
        const key = `${run.runId}\u0000${node.id}`;
        if (nodeHistory.current.has(key)) {
          nodeHistory.current.set(key, {
            state: node.state,
            entering: false,
            settling: false,
          });
        }
      }
    }
  }

  if (dagSource === undefined && dags.length === 0) return null;

  const clipIdPrefix = panelId.replace(/[^A-Za-z0-9_-]/g, "");
  const title = dags.length > 0
    ? dags.map((run) => run.name).join(", ")
    : t("run.dag");
  const useLiveGraph = previewGraph && completeDag.rows.length === 0;
  const liveIndex = selectedLiveRunId === null
    ? 0
    : Math.max(0, dags.findIndex(run => run.runId === selectedLiveRunId));
  const activeLiveRun = dags[liveIndex];
  const sectionProps = {
    t,
    active: true,
    clipIdPrefix,
    nodeHistory,
    onMotionEnd: onNodeMotionEnd,
  } as const;

  return (
    <>
      <div
        className="th-run-dag"
        data-run-section="dag"
        data-motion-epoch={motionEpoch}
      >
        <div className="th-run-dag-head">
          <span className="th-run-dag-title">{title}</span>
          {dagChip !== null && <span className="th-run-section-count">{dagChip}</span>}
          <button
            type="button"
            className="th-btn th-btn--ghost th-run-expand"
            data-run-expand
            title={t("run.expand")}
            aria-label={t("run.expand")}
            onClick={() => setDialogOpen(true)}
          >
            {t("run.expand")}
          </button>
        </div>
        <div className="th-run-dag-preview">
          {previewGraph
            ? <DagSection {...sectionProps} dags={dags} view={view} onViewChange={changeView} />
            : dags.length > 0
              ? <p className="th-activity-dag-name">{title}</p>
              : <p className="th-activity-empty">{t("activity.emptyDag")}</p>}
        </div>
      </div>
      <ModalDialog
        open={expanded}
        variant="wide"
        labelledBy={dialogTitleId}
        closeLabel={t("common.close")}
        onClose={() => setDialogOpen(false)}
      >
        <div className="th-run-dag-dialog">
          <header className="th-run-dag-dialog-head th-dialog-header">
            <span className="th-run-dag-dialog-kicker">{t("run.dag")}</span>
            <div className="th-run-dag-dialog-title-row">
              <h2 id={dialogTitleId} className="th-run-dag-dialog-title th-dialog-title">{title}</h2>
              {dagChip !== null && <span className="th-run-dag-dialog-count">{dagChip}</span>}
            </div>
          </header>
          <div className="th-run-dag-dialog-body" data-run-dag-dialog>
            {useLiveGraph && (dagSource !== undefined || dags.length > 1) && (
              <div className="th-activity-dag-toolbar">
                <DagPager index={liveIndex} total={dags.length}
                  onPrev={() => setSelectedLiveRunId(dags[liveIndex - 1]?.runId ?? null)}
                  onNext={() => setSelectedLiveRunId(dags[liveIndex + 1]?.runId ?? null)} t={t} />
                {dagSource !== undefined && (
                  <button type="button" className="th-activity-view-btn" data-run-dag-refresh onClick={completeDag.retry}>
                    {t("activity.dagRefresh")}
                  </button>
                )}
              </div>
            )}
            {useLiveGraph
              ? activeLiveRun === undefined
                ? <p className="th-activity-empty">{t("activity.emptyDag")}</p>
                : <DagSection
                    {...sectionProps}
                    dags={[activeLiveRun]}
                    view={view}
                    onViewChange={changeView}
                    fillWidth
                  />
              : dagSource !== undefined
              ? <CompleteDagSection
                  data={completeDag}
                  activities={activities}
                  active={expanded}
                  t={t}
                  view={view}
                  onViewChange={changeView}
                  clipIdPrefix={clipIdPrefix}
                  nodeHistory={nodeHistory}
                  onMotionEnd={onNodeMotionEnd}
                  {...(scope === undefined ? {} : { scope })}
                />
              : previewGraph
                ? <DagSection
                    {...sectionProps}
                    dags={dags}
                    view={view}
                    onViewChange={changeView}
                    fillWidth
                  />
                : <p className="th-activity-dag-name">{title}</p>}
          </div>
        </div>
      </ModalDialog>
    </>
  );
}
