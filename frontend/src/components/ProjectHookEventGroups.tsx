import { useT } from "../i18n";
import type { HookSetting } from "./ProjectHookCatalog";

const eventGroups = [
  "SessionStart",
  "SubagentStart",
  "SubagentStop",
  "SessionEnd",
  "SessionDelete",
] as const;

export interface ProjectHookEventGroupsProps {
  readonly workspaceId: string;
  readonly hooks: readonly HookSetting[];
  readonly busy: boolean;
  readonly onChange: (id: string, enabled: boolean) => void;
}

export function ProjectHookEventGroups({ workspaceId, hooks, busy, onChange }: ProjectHookEventGroupsProps) {
  const { t } = useT();
  return (
    <>
      {eventGroups.map(event => (
        <section key={event} className="th-project-automation-event-group">
          <h4 className="th-project-automation-event-heading">{t(`projects.hooks.event.${event}`)}</h4>
          <div className="th-project-automation-list">
            {hooks.filter(hook => hook.event === event).map(({ id, enabled, type }) => {
              const hookName = t(`projects.hooks.${id}`);
              const hookType = t(`projects.hooks.type.${type}`);
              const descriptionId = `th-project-hook-description-${workspaceId}-${id}`;
              return (
                <label key={id} className="th-project-automation-toggle">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label={`${hookName} (${hookType})`}
                    aria-describedby={descriptionId}
                    checked={enabled}
                    disabled={busy}
                    onChange={change => onChange(id, change.currentTarget.checked)}
                  />
                  <span className="th-project-automation-label">
                    <span className="th-project-automation-title">
                      {hookName}
                      <span className="th-project-automation-type">{hookType}</span>
                    </span>
                    <small id={descriptionId}>{t(`projects.hooks.${id}.description`)}</small>
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
