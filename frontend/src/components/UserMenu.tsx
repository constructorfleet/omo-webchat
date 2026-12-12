import { useEffect, useId, useRef, useState } from "react";
import type { ReactElement } from "react";
import { useT } from "../i18n";
import type { AuthUser } from "../features/auth/auth";
import { UserAvatar } from "./UserAvatar";
import {
  IconFile,
  IconGlobe,
  IconKey,
  IconLogOut,
  IconPalette,
  IconSettings,
  IconShield,
  IconUsers,
  IconWrench,
} from "./icons";
import { ModalDialog } from "./ModalDialog";
import type { SettingsSection } from "./SettingsDialog";
import { useMediaQuery } from "../lib/useMediaQuery";
import "../styles/sidebar-user-menu.css";

export interface UserMenuProps {
  readonly user: AuthUser;
  readonly onLogout: () => void;
  readonly onOpenSettings?: (section: SettingsSection) => void;
  readonly onOpenAdmin?: () => void;
  readonly teamName?: string;
  readonly teamMemberCount?: number;
  readonly pendingInvites?: number;
  readonly canManageTeams?: boolean;
}

interface AccountMenuAction {
  readonly section: SettingsSection;
  readonly label: string;
  readonly icon: ReactElement;
  readonly trailing?: ReactElement | undefined;
}

export function UserMenu({
  user,
  onLogout,
  onOpenSettings,
  onOpenAdmin,
  teamName,
  teamMemberCount = 0,
  pendingInvites = 0,
  canManageTeams = false,
}: UserMenuProps) {
  const { t } = useT();
  const compact = useMediaQuery("(max-width: 768px)");
  const [open, setOpen] = useState(false);
  const [rendered, setRendered] = useState(false);
  const [closing, setClosing] = useState(false);
  const toggleId = useId();
  const menuId = useId();
  const dialogLabelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  const firstMenuItemRef = useRef<HTMLButtonElement>(null);
  const showMultiUserSections = user.mode === "multi-user" && onOpenSettings !== undefined;
  const canOpenAdminConsole = user.admin && user.mode !== "password" && onOpenAdmin !== undefined;

  const closeMenu = (): void => {
    if (!open) return;
    setOpen(false);
    setClosing(true);
    toggleRef.current?.focus();
  };

  useEffect(() => {
    if (!open || compact) return;
    firstMenuItemRef.current?.focus({ preventScroll: true });
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Node && !toggleRef.current?.parentElement?.contains(target)) {
        closeMenu();
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        closeMenu();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [compact, open]);

  const actions: readonly AccountMenuAction[] = onOpenSettings === undefined
    ? []
    : [
      { section: "general", label: t("settings.section.general"), icon: <IconSettings size={15} /> },
      ...(showMultiUserSections
        ? [
          { section: "providers" as const, label: t("providers.menu"), icon: <IconGlobe size={15} /> },
          { section: "sshKeys" as const, label: t("sshKeys.menu"), icon: <IconKey size={15} /> },
          { section: "plugins" as const, label: t("resources.menu"), icon: <IconFile size={15} /> },
          { section: "tooling" as const, label: t("settings.section.tooling"), icon: <IconWrench size={15} /> },
        ]
        : []),
      { section: "theming", label: t("settings.section.theming"), icon: <IconPalette size={15} /> },
      {
        section: "teams",
        label: t("teams.title"),
        icon: <IconUsers size={15} />,
        trailing: pendingInvites > 0 ? (
          <span className="th-user-menu-badge">{t("account.pendingInvites", { count: pendingInvites })}</span>
        ) : !canManageTeams && teamName !== undefined ? (
          <span className="th-user-menu-item-trailing">{t("account.view")}</span>
        ) : undefined,
      },
    ];

  const subtitle = teamName !== undefined
    ? t("account.teamSubtitle", { name: teamName, count: teamMemberCount })
    : t(`account.mode.${user.mode}`);

  const openSection = (section: SettingsSection): void => {
    onOpenSettings?.(section);
    closeMenu();
  };

  const menuContent = (
    <>
      <div className="th-user-menu-identity" role="group" aria-label={user.displayName}>
        <UserAvatar displayName={user.displayName} avatarUrl={user.avatarUrl} />
        <span className="th-user-menu-identity-text">
          <span className="th-user-menu-identity-name">{user.displayName}</span>
          <span className="th-user-menu-subtitle">{subtitle}</span>
        </span>
        <span className={`th-account-role${user.admin ? " th-account-role--admin" : ""}`}>
          {user.admin ? t("account.roleAdmin") : t("account.roleMember")}
        </span>
      </div>
      {actions.length > 0 ? <div className="th-user-menu-divider" role="separator" /> : null}
      {actions.map((action, index) => (
        <button
          key={action.section}
          ref={index === 0 ? firstMenuItemRef : undefined}
          className="th-user-menu-item"
          type="button"
          role="menuitem"
          tabIndex={open ? 0 : -1}
          data-section={action.section}
          onClick={() => openSection(action.section)}
        >
          {action.icon}
          <span>{action.label}</span>
          {action.trailing}
        </button>
      ))}
      {canOpenAdminConsole ? (
        <button
          className="th-user-menu-item"
          type="button"
          role="menuitem"
          tabIndex={open ? 0 : -1}
          data-section="admin"
          onClick={() => {
            onOpenAdmin?.();
            closeMenu();
          }}
        >
          <IconShield size={15} />
          <span>{t("admin.menu")}</span>
        </button>
      ) : null}
      <div className="th-user-menu-divider" role="separator" />
      <button
        ref={actions.length === 0 ? firstMenuItemRef : undefined}
        className="th-user-menu-item"
        type="button"
        role="menuitem"
        tabIndex={open ? 0 : -1}
        onClick={onLogout}
      >
        <IconLogOut size={15} />
        <span>{t("sidebar.logout")}</span>
      </button>
    </>
  );

  return (
    <div className="th-user-menu">
      <span className="th-user-menu-identity-inline">
        <UserAvatar displayName={user.displayName} avatarUrl={user.avatarUrl} />
        <span className="th-user-menu-name">{user.displayName}</span>
      </span>
      <div className="th-settings-menu">
        <button
          ref={toggleRef}
          id={toggleId}
          className={`th-btn-icon th-user-menu-toggle${open ? " th-user-menu-toggle--on" : ""}`}
          type="button"
          aria-label={t("settings.title")}
          title={t("settings.title")}
          aria-haspopup={compact ? "dialog" : "menu"}
          aria-expanded={open}
          aria-controls={menuId}
          onClick={() => {
            if (open) {
              closeMenu();
            } else {
              toggleRef.current?.focus();
              setRendered(true);
              setClosing(false);
              setOpen(true);
            }
          }}
        >
          <IconSettings size={15} />
        </button>
      </div>

      {!compact && rendered && (
        <div
          id={menuId}
          className="th-user-menu-panel"
          data-state={closing ? "closing" : "open"}
          role={open ? "menu" : undefined}
          aria-hidden={!open}
          aria-labelledby={toggleId}
          onTransitionEnd={(event) => {
            if (event.currentTarget === event.target && closing) setRendered(false);
          }}
        >
          {menuContent}
        </div>
      )}

      {compact && (
        <ModalDialog
          open={rendered}
          onClose={closeMenu}
          labelledBy={dialogLabelId}
          closeLabel={t("common.close")}
          initialFocusSelector='[role="menuitem"]'
        >
          <span id={dialogLabelId} className="th-visually-hidden">
            {t("sidebar.userMenu", { name: user.displayName })}
          </span>
          <div
            id={menuId}
            className="th-user-menu-panel th-user-menu-sheet"
            data-state={closing ? "closing" : "open"}
            role={open ? "menu" : undefined}
            aria-hidden={!open}
            aria-labelledby={toggleId}
            onTransitionEnd={(event) => {
              if (event.currentTarget === event.target && closing) setRendered(false);
            }}
          >
            {menuContent}
          </div>
        </ModalDialog>
      )}
    </div>
  );
}
