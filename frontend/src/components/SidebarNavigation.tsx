import type { MouseEvent, RefObject } from "react";
import { useT } from "../i18n";
import { IconChevron, IconX } from "./icons";
import { SidebarInviteButton } from "./SidebarAccess";

export interface SidebarNavigationProps {
  readonly collapsed: boolean;
  readonly mobile: boolean;
  readonly toggleRef: RefObject<HTMLButtonElement>;
  readonly onToggleCollapse: (event: MouseEvent<HTMLButtonElement>) => void;
}

export function SidebarNavigation({
  collapsed,
  mobile,
  toggleRef,
  onToggleCollapse,
}: SidebarNavigationProps) {
  const { t } = useT();

  return (
    <div className="th-sidebar-nav">
      <span className="th-sidebar-logo">
        <img className="th-sidebar-logo-icon" src="./icon-192.png" alt="" />
        <span className="th-sidebar-brand">{t("sidebar.nav.brand")}</span>
      </span>
      <div className="th-sidebar-nav-actions">
        <SidebarInviteButton />
        {mobile ? (
          <button
            type="button"
            className="th-btn-icon"
            title={t("sidebar.collapse")}
            aria-expanded={!collapsed}
            aria-controls="th-sidebar-inner"
            onClick={onToggleCollapse}
          >
            <IconX size={15} />
          </button>
        ) : (
          <button
            type="button"
            className="th-btn-icon th-sidebar-toggle"
            ref={toggleRef}
            title={t("sidebar.collapse")}
            aria-label={t("sidebar.collapse")}
            aria-expanded={!collapsed}
            aria-controls="th-sidebar-inner"
            onClick={onToggleCollapse}
          >
            <IconChevron size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
