import { createContext, useContext, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useInviteInbox } from "../features/invites/useInviteInbox";
import { useTeamsManagement } from "../features/teams/useTeamsManagement";
import type { AuthUser } from "../features/auth/auth";
import { useT } from "../i18n";
import type { InviteInboxState } from "../features/invites/useInviteInbox";
import type { TeamsManagementState } from "../features/teams/useTeamsManagement";
import { InvitesDialog } from "./InvitesDialog";
import { SettingsDialog } from "./SettingsDialog";
import type { SettingsSection } from "./SettingsDialog";
import { UserMenu } from "./UserMenu";
import { IconMail, IconSettings } from "./icons";

interface SidebarAccessValue {
  readonly user: AuthUser | null;
  readonly invites: InviteInboxState;
  readonly teams: TeamsManagementState;
  readonly invitesOpen: boolean;
  readonly settingsSection: SettingsSection | null;
  readonly openInvites: () => void;
  readonly openSettings: (section?: SettingsSection) => void;
  readonly closeSettings: () => void;
}

const SidebarAccessContext = createContext<SidebarAccessValue | null>(null);

export interface SidebarAccessProviderProps {
  readonly user: AuthUser | null;
  readonly onProjectAccessChange?: () => void;
  readonly children: ReactNode;
}

export function SidebarAccessProvider({
  user,
  onProjectAccessChange,
  children,
}: SidebarAccessProviderProps) {
  const { t } = useT();
  const [invitesOpen, setInvitesOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const invites = useInviteInbox(user !== null, t, onProjectAccessChange);
  const teams = useTeamsManagement(user !== null, t);
  const value: SidebarAccessValue = {
    user,
    invites,
    teams,
    invitesOpen,
    settingsSection,
    openInvites: () => setInvitesOpen(true),
    openSettings: (section = "general") => setSettingsSection(section),
    closeSettings: () => setSettingsSection(null),
  };

  return (
    <SidebarAccessContext.Provider value={value}>
      {children}
      {user !== null ? (
        <InvitesDialog open={invitesOpen} onClose={() => setInvitesOpen(false)} inbox={invites} />
      ) : null}
    </SidebarAccessContext.Provider>
  );
}

function useSidebarAccess(): SidebarAccessValue {
  const access = useContext(SidebarAccessContext);
  if (access === null) throw new Error("Sidebar access controls require their provider");
  return access;
}

export function SidebarInviteButton() {
  const { user, invites, invitesOpen, openInvites } = useSidebarAccess();
  const { t } = useT();
  if (user === null) return null;
  const label = t("invites.sidebarLabel", { count: invites.invites.length });

  return (
    <button
      type="button"
      className="th-btn-icon th-sidebar-invite-button"
      title={label}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={invitesOpen}
      aria-controls="th-invites-dialog"
      onClick={openInvites}
    >
      <IconMail size={15} />
      {invites.invites.length > 0 ? (
        <span className="th-sidebar-invite-count" aria-hidden="true">{invites.invites.length}</span>
      ) : null}
    </button>
  );
}

export interface SidebarUserMenuProps {
  readonly user: AuthUser;
  readonly onLogout: () => void;
}

export function SidebarUserMenu({ user, onLogout }: SidebarUserMenuProps) {
  const { teams, invites, openSettings } = useSidebarAccess();
  const team = teams.selectedTeam;
  const canManageTeams = team !== null
    && (team.ownerId === user.userId || team.members[user.userId] === "manager");
  return (
    <UserMenu
      user={user}
      onLogout={onLogout}
      onOpenSettings={openSettings}
      {...(team !== null
        ? {
          teamName: team.name,
          teamMemberCount: Math.max(teams.members.length, Object.keys(team.members).length),
        }
        : {})}
      pendingInvites={invites.invites.length}
      canManageTeams={canManageTeams}
    />
  );
}

export interface SidebarSettingsDialogProps {
  readonly onLogout: () => void;
  readonly runningChats: number;
}

export function SidebarSettingsDialog({ onLogout, runningChats }: SidebarSettingsDialogProps) {
  const { user, teams, invites, settingsSection, closeSettings } = useSidebarAccess();
  const lastSectionRef = useRef<SettingsSection>("general");
  if (settingsSection !== null) lastSectionRef.current = settingsSection;
  if (user === null) return null;
  return (
    <SettingsDialog
      open={settingsSection !== null}
      initialSection={settingsSection ?? lastSectionRef.current}
      onClose={closeSettings}
      onLogout={onLogout}
      user={user}
      teams={teams}
      pendingInvites={invites.invites.length}
      runningChats={runningChats}
    />
  );
}

export function SidebarSettingsButton() {
  const { openSettings } = useSidebarAccess();
  const { t } = useT();
  return (
    <div className="th-settings-menu">
      <button
        type="button"
        className="th-btn-icon"
        title={t("settings.title")}
        aria-label={t("settings.title")}
        onClick={() => openSettings("general")}
      >
        <IconSettings size={15} />
      </button>
    </div>
  );
}
