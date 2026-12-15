import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useT } from "../i18n";
import { IconCheck, IconFilter } from "./icons";
import {
  SESSION_FILTER_KEYS,
  SESSION_FILTER_LABEL,
  SHOW_ALL_SESSIONS,
  isSessionFilterActive,
} from "../features/workspace/sessionFilter";
import type { SessionFilter } from "../features/workspace/sessionFilter";

export interface SidebarSessionFilterProps {
  readonly filter: SessionFilter;
  readonly onChange: (filter: SessionFilter) => void;
}

const MENU_ID = "th-sidebar-filter-menu";

export function SidebarSessionFilter({ filter, onChange }: SidebarSessionFilterProps) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const filtering = isSessionFilterActive(filter);
  const label = t(filtering ? "sidebar.filter.labelActive" : "sidebar.filter.label");

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>("[role^='menuitem']")?.focus();
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (target instanceof Node && (menuRef.current?.contains(target) || triggerRef.current?.contains(target))) return;
      setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role^='menuitem']") ?? []);
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0
      : event.key === "End" ? items.length - 1
        : (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
    items[next]?.focus();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`th-btn-icon th-sidebar-filter-trigger${filtering ? " th-sidebar-filter-trigger--active" : ""}`}
        title={label}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={MENU_ID}
        onClick={() => setOpen((current) => !current)}
      >
        <IconFilter size={14} />
        {filtering && <span className="th-sidebar-filter-badge" aria-hidden="true" />}
      </button>
      {open && (
        <div
          ref={menuRef}
          id={MENU_ID}
          role="menu"
          aria-label={t("sidebar.filter.label")}
          className="th-sidebar-filter-menu"
          onKeyDown={onMenuKeyDown}
        >
          {SESSION_FILTER_KEYS.map((key) => (
            <button
              key={key}
              type="button"
              role="menuitemcheckbox"
              aria-checked={filter[key]}
              className="th-sidebar-filter-item"
              onClick={() => onChange({ ...filter, [key]: !filter[key] })}
            >
              <span className="th-sidebar-filter-check" aria-hidden="true">
                {filter[key] ? <IconCheck size={13} /> : null}
              </span>
              {t(SESSION_FILTER_LABEL[key])}
            </button>
          ))}
          <div role="separator" className="th-sidebar-filter-separator" />
          <button
            type="button"
            role="menuitem"
            className="th-sidebar-filter-item"
            aria-disabled={!filtering || undefined}
            onClick={() => onChange(SHOW_ALL_SESSIONS)}
          >
            <span className="th-sidebar-filter-check" aria-hidden="true" />
            {t("sidebar.filter.showAll")}
          </button>
        </div>
      )}
    </>
  );
}
