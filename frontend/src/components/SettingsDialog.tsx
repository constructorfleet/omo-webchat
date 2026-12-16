import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";
import { useConfirm } from "./ConfirmDialog";
import { ModalDialog } from "./ModalDialog";
import { useT } from "../i18n";
import { useTheme } from "../app-config";
import type { AuthUser } from "../features/auth/auth";
import { UserAvatar } from "./UserAvatar";
import { AdminConsoleDialog } from "../features/admin/AdminConsoleDialog";
import { EngineRestartDialog } from "../features/system/EngineRestartDialog";
import { SystemStatsModal } from "../features/system/SystemStatsModal";
import { UserStorageModal } from "../features/storage/UserStorageModal";
import { RetainedWorkModal } from "../features/workspace/RetainedWork";
import { ProvidersDialog } from "../features/providers/ProvidersDialog";
import { SshKeysDialog } from "../features/sshKeys/SshKeysDialog";
import { SkillsPluginsDialog } from "../features/resources/SkillsPluginsDialog";
import { ToolAuthSection } from "../features/resources/ToolAuthSection";
import { ToolsSection } from "../features/resources/ToolsSection";
import { NativeConfigSection } from "../features/nativeConfig/NativeConfigSection";
import { OmoConfigDialog } from "../features/omoConfig/OmoConfigDialog";
import { TurnDisplaySettingsEditor } from "../features/turnDisplay/TurnDisplaySettingsEditor";
import { useTurnDisplaySettings } from "../features/turnDisplay/useTurnDisplaySettings";
import { AgentSettingsDialog } from "../features/agentSettings/AgentSettingsDialog";
import { HomeFilesDialog } from "../features/homeFiles/HomeFilesDialog";
import { HOME_TERMINAL_PATH, terminalAccess } from "../features/shell/shell";
import { TerminalDialog } from "../features/shell/TerminalDialog";
import { ModelsSection } from "../features/models/ModelsSection";
import type { TeamsManagementState } from "../features/teams/useTeamsManagement";
import { TeamsDialog } from "./TeamsDialog";
import {
  IconActivity,
  IconChevron,
  IconFile,
  IconFilter,
  IconFolder,
  IconGlobe,
  IconKey,
  IconLogOut,
  IconPalette,
  IconPower,
  IconSettings,
  IconTerminal,
  IconUsers,
  IconWrench,
} from "./icons";
import { FONT_PRESETS, FONT_SIZE_MAX, FONT_SIZE_MIN } from "../lib/font";
import { THEME_OPTIONS } from "../lib/theme";
import "../styles/sidebar-user-menu.css";
import "../styles/settings-dialog.css";

export type SettingsSection =
  | "general"
  | "turnDisplay"
  | "models"
  | "theming"
  | "providers"
  | "sshKeys"
  | "plugins"
  | "tooling"
  | "teams";

export interface SettingsDialogProps {
  readonly open: boolean;
  readonly initialSection?: SettingsSection;
  readonly onClose: () => void;
  readonly onLogout: () => void;
  readonly user: AuthUser;
  readonly teams: TeamsManagementState;
  readonly pendingInvites: number;
  readonly runningChats: number;
}

interface SettingsNavItem {
  readonly id: SettingsSection;
  readonly label: string;
  readonly description: string;
  readonly icon: ReactElement;
  readonly badge: string | null;
}

function UserTurnDisplaySettings() {
  const scope = { kind: "user" } as const;
  const state = useTurnDisplaySettings(scope);
  return <TurnDisplaySettingsEditor scope={scope} state={state} />;
}

/** The tooling pane: CLI authentication, PATH programs, and native MCP/LSP configuration files. */
function ToolingPanel({
  active,
  user,
  onDirtyChange,
}: {
  readonly active: boolean;
  readonly user: AuthUser;
  readonly onDirtyChange: (dirty: boolean) => void;
}) {
  const [toolAuthDirty, setToolAuthDirty] = useState(false);
  const [toolsDirty, setToolsDirty] = useState(false);
  const [nativeDirty, setNativeDirty] = useState(false);
  useEffect(() => {
    onDirtyChange(toolAuthDirty || toolsDirty || nativeDirty);
  }, [toolAuthDirty, toolsDirty, nativeDirty, onDirtyChange]);
  return (
    <>
      <ToolAuthSection active={active} onDirtyChange={setToolAuthDirty} />
      <ToolsSection active={active} onDirtyChange={setToolsDirty} />
      <NativeConfigSection active={active} onDirtyChange={setNativeDirty} />
    </>
  );
}

export function SettingsDialog({
  open,
  initialSection = "general",
  onClose,
  onLogout,
  user,
  teams,
  pendingInvites,
  runningChats,
}: SettingsDialogProps) {
  const { t, lang, setLang, font, setFont, fontSize, setFontSize } = useT();
  const { theme, setTheme } = useTheme();
  const { confirm, dialog: discardDialog } = useConfirm(t);
  const dialogTitleId = useId();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [visited, setVisited] = useState<ReadonlySet<SettingsSection>>(() => new Set([initialSection]));
  const [toolingDirty, setToolingDirty] = useState(false);
  const [providersDirty, setProvidersDirty] = useState(false);
  const [pluginsDirty, setPluginsDirty] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [userStorageOpen, setUserStorageOpen] = useState(false);
  const [retainedWorkOpen, setRetainedWorkOpen] = useState(false);
  const [engineRestartOpen, setEngineRestartOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [omoConfigOpen, setOmoConfigOpen] = useState(false);
  const [agentSettingsOpen, setAgentSettingsOpen] = useState(false);
  const [homeFilesOpen, setHomeFilesOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const tabRefs = useRef<Partial<Record<SettingsSection, HTMLButtonElement>>>({});

  useEffect(() => {
    if (!open) return;
    setSection(initialSection);
    setVisited(new Set([initialSection]));
    setToolingDirty(false);
    setProvidersDirty(false);
    setPluginsDirty(false);
  }, [initialSection, open]);

  const isMultiUser = user.mode === "multi-user";
  const isAdmin = user.admin;
  const canOpenAdminConsole = isAdmin && user.mode !== "password";
  // Only multi-user accounts own a home; the break-glass local admin has none.
  const hasHome = isMultiUser && user.userId !== "local";
  const terminal = terminalAccess(user);
  // Same audience as the personal omo config editor whose file the Models tab edits.
  const canEditOmoConfig = isMultiUser || isAdmin;
  const items: readonly SettingsNavItem[] = [
    {
      id: "general",
      label: t("settings.section.general"),
      description: t("settings.section.generalDesc"),
      icon: <IconSettings size={15} />,
      badge: null,
    },
    {
      id: "turnDisplay",
      label: t("turnDisplay.title"),
      description: t("settings.section.turnDisplayDesc"),
      icon: <IconActivity size={15} />,
      badge: null,
    },
    ...(canEditOmoConfig
      ? [
        {
          id: "models" as const,
          label: t("settings.section.models"),
          description: t("settings.section.modelsDesc"),
          icon: <IconFilter size={15} />,
          badge: null,
        },
      ]
      : []),
    ...(isMultiUser
      ? [
        {
          id: "providers" as const,
          label: t("providers.menu"),
          description: t("settings.section.providersDesc"),
          icon: <IconGlobe size={15} />,
          badge: null,
        },
        {
          id: "sshKeys" as const,
          label: t("sshKeys.menu"),
          description: t("settings.section.sshKeysDesc"),
          icon: <IconKey size={15} />,
          badge: null,
        },
        {
          id: "plugins" as const,
          label: t("resources.menu"),
          description: t("settings.section.pluginsDesc"),
          icon: <IconFile size={15} />,
          badge: null,
        },
        {
          id: "tooling" as const,
          label: t("settings.section.tooling"),
          description: t("settings.section.toolingDesc"),
          icon: <IconWrench size={15} />,
          badge: null,
        },
      ]
      : []),
    {
      id: "theming",
      label: t("settings.section.theming"),
      description: t("settings.section.themingDesc"),
      icon: <IconPalette size={15} />,
      badge: null,
    },
    {
      id: "teams",
      label: t("teams.title"),
      description: t("settings.section.teamsDesc"),
      icon: <IconUsers size={15} />,
      badge: pendingInvites > 0 ? t("account.pendingInvites", { count: pendingInvites }) : null,
    },
  ];

  const activeItem = items.find((item) => item.id === section) ?? items[0];
  if (activeItem === undefined) throw new Error("Settings navigation requires at least one section");
  const activate = (next: SettingsSection): void => {
    setSection(next);
    setVisited((current) => {
      if (current.has(next)) return current;
      const copy = new Set(current);
      copy.add(next);
      return copy;
    });
  };

  const confirmDiscard = async (discardedSection?: SettingsSection): Promise<boolean> => {
    const toolingOnly = discardedSection === "tooling"
      || (discardedSection === undefined && toolingDirty && !providersDirty && !pluginsDirty);
    const accepted = await confirm({
      title: t(toolingOnly ? "settings.toolingDiscardTitle" : "resources.discardTitle"),
      message: t(toolingOnly ? "settings.toolingDiscardMessage" : "resources.discardMessage"),
      confirmLabel: t("resources.discardConfirm"),
      cancelLabel: t("common.cancel"),
    });
    if (accepted) {
      if (discardedSection !== undefined) {
        setVisited((current) => {
          if (!current.has(discardedSection)) return current;
          const next = new Set(current);
          next.delete(discardedSection);
          return next;
        });
      }
      if (discardedSection === undefined || discardedSection === "tooling") setToolingDirty(false);
      if (discardedSection === undefined || discardedSection === "providers") setProvidersDirty(false);
      if (discardedSection === undefined || discardedSection === "plugins") setPluginsDirty(false);
    }
    return accepted;
  };

  const requestSection = async (next: SettingsSection): Promise<boolean> => {
    if (next === section) return true;
    const currentDirty = (section === "tooling" && toolingDirty)
      || (section === "providers" && providersDirty)
      || (section === "plugins" && pluginsDirty);
    if (currentDirty && !(await confirmDiscard(section))) return false;
    activate(next);
    return true;
  };

  const requestClose = async (): Promise<void> => {
    if ((toolingDirty || providersDirty || pluginsDirty) && !(await confirmDiscard())) return;
    onClose();
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    let targetIndex: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowDown":
        targetIndex = (index + 1) % items.length;
        break;
      case "ArrowLeft":
      case "ArrowUp":
        targetIndex = (index + items.length - 1) % items.length;
        break;
      case "Home":
        targetIndex = 0;
        break;
      case "End":
        targetIndex = items.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    const target = items[targetIndex];
    if (target === undefined) return;
    void requestSection(target.id).then((moved) => {
      if (moved) tabRefs.current[target.id]?.focus();
    });
  };

  const tabId = (id: SettingsSection): string => `th-settings-tab-${id}`;
  const panelId = (id: SettingsSection): string => `th-settings-panel-${id}`;

  return (
    <>
      <ModalDialog
        open={open}
        onClose={() => { void requestClose(); }}
        labelledBy={dialogTitleId}
        id="th-settings-dialog"
        closeLabel={t("common.close")}
        initialFocusSelector='[role="tab"][aria-selected="true"]'
      >
        <div className="th-settings-shell">
          <aside className="th-settings-rail">
            <button type="button" className="th-settings-back" onClick={() => void requestClose()}>
              <IconChevron size={15} className="th-settings-back-icon" />
              <span>{t("settings.backToChat")}</span>
            </button>
            <div className="th-settings-rail-heading">
              <h2 id={dialogTitleId} className="th-settings-rail-title">{t("settings.title")}</h2>
              {teams.selectedTeam !== null ? (
                <span className="th-settings-rail-group">{teams.selectedTeam.name}</span>
              ) : null}
            </div>
            <div
              className="th-settings-nav"
              role="tablist"
              aria-label={t("settings.title")}
              aria-orientation="vertical"
            >
              {items.map((item, index) => (
                <button
                  key={item.id}
                  ref={(element) => {
                    if (element === null) delete tabRefs.current[item.id];
                    else tabRefs.current[item.id] = element;
                  }}
                  type="button"
                  role="tab"
                  id={tabId(item.id)}
                  aria-controls={visited.has(item.id) ? panelId(item.id) : undefined}
                  aria-selected={section === item.id}
                  tabIndex={section === item.id ? 0 : -1}
                  className="th-settings-nav-item"
                  onClick={() => void requestSection(item.id)}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                >
                  {item.icon}
                  <span className="th-settings-nav-label">{item.label}</span>
                  {item.badge !== null ? (
                    <span className="th-settings-nav-badge">{item.badge}</span>
                  ) : null}
                </button>
              ))}
            </div>
            <div className="th-settings-rail-footer">
              <button type="button" className="th-settings-nav-item th-settings-logout" onClick={onLogout}>
                <IconLogOut size={15} />
                <span className="th-settings-nav-label">{t("sidebar.logout")}</span>
              </button>
              <div className="th-settings-rail-user">
                <UserAvatar displayName={user.displayName} avatarUrl={user.avatarUrl} />
                <span className="th-settings-rail-user-name">{user.displayName}</span>
                <span className={`th-account-role${isAdmin ? " th-account-role--admin" : ""}`}>
                  {isAdmin ? t("account.roleAdmin") : t("account.roleMember")}
                </span>
              </div>
            </div>
          </aside>

          <div className="th-settings-pane">
            <header className="th-settings-pane-header th-dialog-header">
              <h2 className="th-dialog-title">{activeItem.label}</h2>
              <p>{activeItem.description}</p>
            </header>

            {visited.has("general") ? (
              <div
                className="th-settings-pane-body"
                id={panelId("general")}
                role="tabpanel"
                aria-labelledby={tabId("general")}
                hidden={section !== "general"}
              >
                <section className="th-settings-group" aria-labelledby="th-settings-preferences-title">
                  <header className="th-settings-group-header">
                    <h3 id="th-settings-preferences-title">{t("settings.preferences")}</h3>
                    <p>{t("settings.preferencesHint")}</p>
                  </header>
                  <div className="th-settings-card">
                    <div className="th-settings-row">
                      <div className="th-settings-row-copy">
                        <span className="th-settings-row-label">{t("settings.language")}</span>
                        <span className="th-settings-row-hint">{t("settings.languageHint")}</span>
                      </div>
                      <div className="th-settings-seg" role="radiogroup" aria-label={t("settings.language")}>
                        {(["en", "ko"] as const).map((code) => (
                          <button
                            key={code}
                            type="button"
                            role="radio"
                            aria-checked={lang === code}
                            className={`th-settings-seg-btn${lang === code ? " th-settings-seg-btn--on" : ""}`}
                            onClick={() => setLang(code)}
                          >
                            {code.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="th-settings-row">
                      <div className="th-settings-row-copy">
                        <span className="th-settings-row-label">{t("settings.userStorage")}</span>
                        <span className="th-settings-row-hint">{t("settings.userStorageHint")}</span>
                      </div>
                      <button
                        type="button"
                        className="th-btn th-btn--ghost th-settings-item"
                        aria-label={t("settings.userStorage")}
                        aria-haspopup="dialog"
                        aria-controls="th-user-storage-dialog"
                        title={t("settings.userStorage")}
                        onClick={() => setUserStorageOpen(true)}
                      >
                        <IconFolder size={14} />
                        <span className="th-settings-item-label">{t("settings.userStorage")}</span>
                      </button>
                    </div>
                    <div className="th-settings-row">
                      <div className="th-settings-row-copy">
                        <span className="th-settings-row-label">{t("workspace.retained.settingsTitle")}</span>
                        <span className="th-settings-row-hint">{t("workspace.retained.settingsHint")}</span>
                      </div>
                      <button
                        type="button"
                        className="th-btn th-btn--ghost th-settings-item"
                        aria-label={t("workspace.retained.settingsTitle")}
                        aria-haspopup="dialog"
                        aria-controls="th-retained-work-dialog"
                        title={t("workspace.retained.settingsTitle")}
                        onClick={() => setRetainedWorkOpen(true)}
                      >
                        <IconActivity size={14} />
                        <span className="th-settings-item-label">{t("workspace.retained.settingsTitle")}</span>
                      </button>
                    </div>
                    {isMultiUser || isAdmin ? (
                      <div className="th-settings-row">
                        <div className="th-settings-row-copy">
                          <span className="th-settings-row-label">{t("omoConfig.userTitle")}</span>
                          <span className="th-settings-row-hint">{t("omoConfig.userIntro")}</span>
                        </div>
                        <button
                          type="button"
                          className="th-btn th-btn--ghost th-settings-item"
                          aria-label={t("omoConfig.menu")}
                          title={t("omoConfig.menu")}
                          onClick={() => setOmoConfigOpen(true)}
                        >
                          <IconFile size={14} />
                          <span className="th-settings-item-label">{t("omoConfig.menu")}</span>
                        </button>
                      </div>
                    ) : null}
                    {isMultiUser || isAdmin ? (
                      <div className="th-settings-row">
                        <div className="th-settings-row-copy">
                          <span className="th-settings-row-label">{t("agentSettings.title")}</span>
                          <span className="th-settings-row-hint">{t("agentSettings.menuHint")}</span>
                        </div>
                        <button
                          type="button"
                          className="th-btn th-btn--ghost th-settings-item"
                          aria-label={t("agentSettings.menu")}
                          title={t("agentSettings.menu")}
                          onClick={() => setAgentSettingsOpen(true)}
                        >
                          <IconFile size={14} />
                          <span className="th-settings-item-label">{t("agentSettings.menu")}</span>
                        </button>
                      </div>
                    ) : null}
                    {hasHome ? (
                      <div className="th-settings-row">
                        <div className="th-settings-row-copy">
                          <span className="th-settings-row-label">{t("homeFiles.title")}</span>
                          <span className="th-settings-row-hint">{t("homeFiles.menuHint")}</span>
                        </div>
                        <button
                          type="button"
                          className="th-btn th-btn--ghost th-settings-item"
                          aria-label={t("homeFiles.menu")}
                          title={t("homeFiles.menu")}
                          onClick={() => setHomeFilesOpen(true)}
                        >
                          <IconFolder size={14} />
                          <span className="th-settings-item-label">{t("homeFiles.menu")}</span>
                        </button>
                      </div>
                    ) : null}
                    {terminal !== "none" ? (
                      <div className="th-settings-row">
                        <div className="th-settings-row-copy">
                          <span className="th-settings-row-label">{t("shell.title")}</span>
                          <span className="th-settings-row-hint">{t(terminal === "root" ? "shell.menuHintRoot" : "shell.menuHint")}</span>
                        </div>
                        <button
                          type="button"
                          className="th-btn th-btn--ghost th-settings-item"
                          aria-label={t("shell.menu")}
                          title={t("shell.menu")}
                          onClick={() => setTerminalOpen(true)}
                        >
                          <IconTerminal size={14} />
                          <span className="th-settings-item-label">{t("shell.menu")}</span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                </section>

                {isAdmin ? (
                  <section className="th-settings-group" aria-labelledby="th-settings-admin-title">
                    <header className="th-settings-group-header">
                      <h3 id="th-settings-admin-title">{t("settings.administration")}</h3>
                      <p>{t("settings.administrationHint")}</p>
                    </header>
                    <div className="th-settings-card">
                      {canOpenAdminConsole ? (
                        <div className="th-settings-row">
                          <div className="th-settings-row-copy">
                            <span className="th-settings-row-label">{t("admin.menu")}</span>
                            <span className="th-settings-row-hint">{t("settings.adminConsoleHint")}</span>
                          </div>
                          <button
                            type="button"
                            className="th-btn th-btn--ghost th-settings-item"
                            aria-label={t("admin.menu")}
                            title={t("admin.menu")}
                            onClick={() => setAdminOpen(true)}
                          >
                            <IconSettings size={14} />
                            <span className="th-settings-item-label">{t("admin.menu")}</span>
                          </button>
                        </div>
                      ) : null}
                      <div className="th-settings-row">
                        <div className="th-settings-row-copy">
                          <span className="th-settings-row-label">{t("settings.systemStats")}</span>
                          <span className="th-settings-row-hint">{t("settings.systemStatsHint")}</span>
                        </div>
                        <button
                          type="button"
                          className="th-btn th-btn--ghost th-settings-item"
                          aria-label={t("settings.systemStats")}
                          title={t("settings.systemStats")}
                          onClick={() => setStatsOpen(true)}
                        >
                          <IconActivity size={14} />
                          <span className="th-settings-item-label">{t("settings.systemStats")}</span>
                        </button>
                      </div>
                      <div className="th-settings-row">
                        <div className="th-settings-row-copy">
                          <span className="th-settings-row-label">{t("settings.engineRestart")}</span>
                          <span className="th-settings-row-hint">{t("settings.engineRestartHint")}</span>
                        </div>
                        <button
                          type="button"
                          className="th-btn th-btn--ghost th-settings-item"
                          aria-label={t("settings.engineRestart")}
                          title={t("settings.engineRestart")}
                          onClick={() => setEngineRestartOpen(true)}
                        >
                          <IconPower size={14} />
                          <span className="th-settings-item-label">{t("settings.engineRestart")}</span>
                        </button>
                      </div>
                    </div>
                  </section>
                ) : null}
              </div>
            ) : null}

            {open && visited.has("turnDisplay") ? (
              <div
                className="th-settings-pane-body"
                id={panelId("turnDisplay")}
                role="tabpanel"
                aria-labelledby={tabId("turnDisplay")}
                hidden={section !== "turnDisplay"}
              >
                <UserTurnDisplaySettings />
              </div>
            ) : null}

            {canEditOmoConfig && visited.has("models") ? (
              <div
                className="th-settings-pane-body"
                id={panelId("models")}
                role="tabpanel"
                aria-labelledby={tabId("models")}
                hidden={section !== "models"}
              >
                <ModelsSection />
              </div>
            ) : null}

            {visited.has("theming") ? (
              <div
                className="th-settings-pane-body"
                id={panelId("theming")}
                role="tabpanel"
                aria-labelledby={tabId("theming")}
                hidden={section !== "theming"}
              >
                <section className="th-settings-group" aria-labelledby="th-settings-appearance-title">
                  <header className="th-settings-group-header">
                    <h3 id="th-settings-appearance-title">{t("settings.appearance")}</h3>
                    <p>{t("settings.appearanceHint")}</p>
                  </header>
                  <div className="th-settings-card">
                    <div className="th-settings-row">
                      <div className="th-settings-row-copy">
                        <span className="th-settings-row-label">{t("settings.theme")}</span>
                        <span className="th-settings-row-hint">{t("settings.themeHint")}</span>
                      </div>
                      <div className="th-settings-seg" role="radiogroup" aria-label={t("settings.theme")}>
                        {THEME_OPTIONS.map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            role="radio"
                            aria-checked={theme === option.id}
                            className={`th-settings-seg-btn${theme === option.id ? " th-settings-seg-btn--on" : ""}`}
                            onClick={() => setTheme(option.id)}
                          >
                            {t(option.labelKey)}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="th-settings-row">
                      <div className="th-settings-row-copy">
                        <span className="th-settings-row-label">{t("settings.font")}</span>
                        <span className="th-settings-row-hint">{t("settings.fontHint")}</span>
                      </div>
                      <select
                        className="th-settings-select"
                        value={font}
                        aria-label={t("settings.font")}
                        onChange={(ev) => {
                          const preset = FONT_PRESETS.find((p) => p.id === ev.target.value);
                          if (preset) setFont(preset.id);
                        }}
                      >
                        {FONT_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {t(p.labelKey)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="th-settings-row">
                      <div className="th-settings-row-copy">
                        <span className="th-settings-row-label">{t("settings.fontSize")}</span>
                        <span className="th-settings-row-hint">{t("settings.fontSizeHint")}</span>
                      </div>
                      <div className="th-settings-size">
                        <button
                          type="button"
                          className="th-settings-size-btn"
                          aria-label={t("settings.fontSizeDecrease")}
                          disabled={fontSize <= FONT_SIZE_MIN}
                          onClick={() => setFontSize(fontSize - 1)}
                        >
                          −
                        </button>
                        <span className="th-settings-size-value">{fontSize}px</span>
                        <button
                          type="button"
                          className="th-settings-size-btn"
                          aria-label={t("settings.fontSizeIncrease")}
                          disabled={fontSize >= FONT_SIZE_MAX}
                          onClick={() => setFontSize(fontSize + 1)}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            ) : null}

            {isMultiUser && visited.has("providers") ? (
              <div
                className="th-settings-pane-body th-settings-pane-body--embed"
                id={panelId("providers")}
                role="tabpanel"
                aria-labelledby={tabId("providers")}
                hidden={section !== "providers"}
              >
                <ProvidersDialog open embedded onClose={onClose} onDirtyChange={setProvidersDirty} />
              </div>
            ) : null}

            {isMultiUser && visited.has("sshKeys") ? (
              <div
                className="th-settings-pane-body th-settings-pane-body--embed"
                id={panelId("sshKeys")}
                role="tabpanel"
                aria-labelledby={tabId("sshKeys")}
                hidden={section !== "sshKeys"}
              >
                <SshKeysDialog open embedded onClose={onClose} />
              </div>
            ) : null}

            {isMultiUser && visited.has("plugins") ? (
              <div
                className="th-settings-pane-body th-settings-pane-body--embed"
                id={panelId("plugins")}
                role="tabpanel"
                aria-labelledby={tabId("plugins")}
                hidden={section !== "plugins"}
              >
                <SkillsPluginsDialog open embedded onClose={onClose} user={user} teams={teams} onDirtyChange={setPluginsDirty} />
              </div>
            ) : null}

            {isMultiUser && visited.has("tooling") ? (
              <div
                className="th-settings-pane-body"
                id={panelId("tooling")}
                role="tabpanel"
                aria-labelledby={tabId("tooling")}
                hidden={section !== "tooling"}
              >
                <ToolingPanel active={section === "tooling"} user={user} onDirtyChange={setToolingDirty} />
              </div>
            ) : null}

            {visited.has("teams") ? (
              <div
                className="th-settings-pane-body th-settings-pane-body--embed"
                id={panelId("teams")}
                role="tabpanel"
                aria-labelledby={tabId("teams")}
                hidden={section !== "teams"}
              >
                <TeamsDialog open embedded onClose={onClose} user={user} teams={teams} />
              </div>
            ) : null}
          </div>
        </div>
      </ModalDialog>
      {discardDialog}
      <SystemStatsModal open={statsOpen} onClose={() => setStatsOpen(false)} />
      <UserStorageModal open={userStorageOpen} onClose={() => setUserStorageOpen(false)} />
      <RetainedWorkModal open={retainedWorkOpen} onClose={() => setRetainedWorkOpen(false)} />
      <EngineRestartDialog
        open={engineRestartOpen}
        onClose={() => setEngineRestartOpen(false)}
        runningChats={runningChats}
        mode={user.mode}
      />
      {adminOpen && canOpenAdminConsole ? (
        <AdminConsoleDialog open onClose={() => setAdminOpen(false)} user={user} />
      ) : null}
      <OmoConfigDialog
        scope={omoConfigOpen ? { kind: "user" } : null}
        onClose={() => setOmoConfigOpen(false)}
      />
      <AgentSettingsDialog open={agentSettingsOpen} onClose={() => setAgentSettingsOpen(false)} />
      {homeFilesOpen && hasHome ? <HomeFilesDialog onClose={() => setHomeFilesOpen(false)} /> : null}
      {terminalOpen && terminal !== "none" ? (
        <TerminalDialog title={t("shell.title")} path={HOME_TERMINAL_PATH} root={terminal === "root"} onClose={() => setTerminalOpen(false)} />
      ) : null}
    </>
  );
}
