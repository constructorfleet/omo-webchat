import type { Translate } from "../../i18n";
import { ActivityChip } from "./activityShelfSections";
import { dagNodeTitle } from "./dagNodeTitle";
import { nodeStatusKind, statusLabel } from "./activityShelfModel";
import type { ActivityDagNode } from "./activityTypes";

export interface ActivityDagNodeInspectorProps {
  readonly node: ActivityDagNode;
  readonly nodesById: ReadonlyMap<string, ActivityDagNode>;
  readonly t: Translate;
}

export function ActivityDagNodeInspector({ node, nodesById, t }: ActivityDagNodeInspectorProps) {
  return (
    <div className="th-activity-dag-inspector" data-activity-dag-inspector data-activity-dag-inspector-node={node.id} role="status">
      <div className="th-activity-dag-inspector-head">
        <span className="th-activity-dag-inspector-title">{dagNodeTitle(node)}</span>
        <ActivityChip kind={nodeStatusKind(node.state)} label={statusLabel(t, node.state)} />
      </div>
      <dl className="th-activity-dag-inspector-grid">
        <div>
          <dt>{t("activity.dagDependencies")}</dt>
          <dd>{node.dependsOn.length === 0
            ? t("activity.dagNoDependencies")
            : node.dependsOn.map(id => dagNodeTitle(nodesById.get(id) ?? { id })).join(", ")}</dd>
        </div>
        {node.taskId !== undefined && <div><dt>{t("activity.dagTaskId")}</dt><dd>{node.taskId}</dd></div>}
        {node.attempt !== undefined && <div><dt>{t("activity.dagAttempt")}</dt><dd>{node.attempt}</dd></div>}
        {node.turns !== undefined && <div><dt>{t("activity.dagTurns")}</dt><dd>{node.turns}</dd></div>}
        {node.toolCalls !== undefined && <div><dt>{t("activity.dagToolCalls")}</dt><dd>{node.toolCalls}</dd></div>}
        {node.startedAt !== undefined && <div><dt>{t("activity.dagStarted")}</dt><dd>{node.startedAt}</dd></div>}
        {node.completedAt !== undefined && <div><dt>{t("activity.dagCompleted")}</dt><dd>{node.completedAt}</dd></div>}
      </dl>
      {(node.currentTool !== undefined || node.activity !== undefined || node.lastAssistantLine !== undefined) && (
        <p className="th-activity-dag-inspector-live">
          {[node.activity, node.currentTool, node.lastAssistantLine].filter(Boolean).join(" · ")}
        </p>
      )}
      <p className="th-activity-dag-inspector-prompt" data-activity-dag-inspector-prompt>{node.prompt}</p>
    </div>
  );
}
