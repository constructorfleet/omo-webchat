import { useRef, useState, type KeyboardEvent } from "react";
import { useT } from "../i18n";
import type { Workspace } from "../features/workspace/workspace";
import type { ProjectSharingState } from "../features/workspace/useProjectSharing";
import { runViewTransition } from "../lib/viewTransition";
import { LoadingStatus } from "./LoadingStatus";
import { ProjectShareAccess } from "./ProjectShareAccess";
import { ProjectSharePeople } from "./ProjectSharePeople";
import { ProjectTurnDisplaySettings } from "./ProjectTurnDisplaySettings";

type ShareTab = "people" | "access" | "transcript";

interface ProjectShareContentProps {
  readonly workspace: Workspace;
  readonly sharing: ProjectSharingState;
}

export function ProjectShareContent({ workspace, sharing }: ProjectShareContentProps) {
  const { t } = useT();
  const [activeTab, setActiveTab] = useState<ShareTab>("people");
  const tabRefs = useRef<Partial<Record<ShareTab, HTMLButtonElement>>>({});
  const canManage = (workspace.role ?? "owner") === "owner";
  const tabs: readonly ShareTab[] = canManage ? ["people", "access", "transcript"] : ["people"];
  const selectedTab = tabs.includes(activeTab) ? activeTab : "people";
  const labels: Readonly<Record<ShareTab, string>> = {
    people: t("projects.share.tab.people"),
    access: t("projects.share.tab.access"),
    transcript: t("projects.share.tab.transcript"),
  };
  const selectTab = (tab: ShareTab): void => {
    if (tab === selectedTab) return;
    runViewTransition(() => setActiveTab(tab));
  };
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const currentIndex = tabs.indexOf(selectedTab);
    const nextIndex = event.key === "ArrowRight"
      ? (currentIndex + 1) % tabs.length
      : event.key === "ArrowLeft"
        ? (currentIndex - 1 + tabs.length) % tabs.length
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.length - 1
            : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    if (next === undefined) return;
    selectTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="th-project-share">
      <header className="th-project-share-header th-dialog-header">
        <h2 id="th-project-share-title" className="th-dialog-title">{t("projects.share.title", { name: workspace.name })}</h2>
        <p>{t("projects.share.warning")}</p>
      </header>
      <div className="th-project-share-body th-dialog-scroll">
        {sharing.error !== null ? (
          <p className="th-alert th-alert--error" role="alert">{sharing.error}</p>
        ) : null}
        {sharing.notice !== null ? (
          <p className="th-project-share-notice" role="status">{sharing.notice}</p>
        ) : null}
        {sharing.loading ? (
          <LoadingStatus className="th-project-share-loading">{t("projects.share.loading")}</LoadingStatus>
        ) : (
          <>
            <div className="th-project-share-tabs" role="tablist" aria-label={t("projects.share.title", { name: workspace.name })} onKeyDown={onTabKeyDown}>
              {tabs.map((tab) => (
                <button
                  key={tab}
                  ref={(element) => {
                    if (element) tabRefs.current[tab] = element;
                    else delete tabRefs.current[tab];
                  }}
                  id={`th-project-share-tab-${tab}`}
                  type="button"
                  role="tab"
                  aria-selected={selectedTab === tab}
                  aria-controls={`th-project-share-panel-${tab}`}
                  tabIndex={selectedTab === tab ? 0 : -1}
                  className="th-project-share-tab"
                  onClick={() => selectTab(tab)}
                >
                  {labels[tab]}
                </button>
              ))}
            </div>
            <section
              id="th-project-share-panel-people"
              className="th-project-share-panel"
              role="tabpanel"
              aria-labelledby="th-project-share-tab-people"
              tabIndex={0}
              hidden={selectedTab !== "people"}
            >
              <ProjectSharePeople workspace={workspace} sharing={sharing} />
            </section>
            <section
              id="th-project-share-panel-access"
              className="th-project-share-panel"
              role="tabpanel"
              aria-labelledby="th-project-share-tab-access"
              tabIndex={0}
              hidden={selectedTab !== "access"}
            >
              <ProjectShareAccess workspace={workspace} sharing={sharing} />
            </section>
            <section
              id="th-project-share-panel-transcript"
              className="th-project-share-panel"
              role="tabpanel"
              aria-labelledby="th-project-share-tab-transcript"
              tabIndex={0}
              hidden={selectedTab !== "transcript"}
            >
              <div className="th-project-share-section">
                <ProjectTurnDisplaySettings workspaceId={workspace.id} />
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
