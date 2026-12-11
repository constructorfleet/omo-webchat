import { useT } from "../i18n";
import type { AuthUser } from "../features/auth/auth";
import { IconLogOut } from "./icons";
import {
  SidebarSettingsButton,
  SidebarSettingsDialog,
  SidebarUserMenu,
} from "./SidebarAccess";

export interface SidebarFooterProps {
  readonly user: AuthUser | null;
  readonly onLogout: () => void;
  readonly runningChats: number;
}

export function SidebarFooter({ user, onLogout, runningChats }: SidebarFooterProps) {
  const { t } = useT();

  return (
    <>
      <div className="th-sidebar-footer">
        {user ? (
          <SidebarUserMenu user={user} onLogout={onLogout} />
        ) : (
          <>
            <div className="th-sidebar-footer-spacer" />
            <button
              type="button"
              className="th-btn-icon"
              title={t("sidebar.logout")}
              aria-label={t("sidebar.logout")}
              onClick={onLogout}
            >
              <IconLogOut size={15} />
            </button>
          </>
        )}
        {user ? <SidebarSettingsButton /> : null}
      </div>
      <SidebarSettingsDialog onLogout={onLogout} runningChats={runningChats} />
    </>
  );
}
