import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "../i18n";
import { ContextMenu } from "./ContextMenu";

/**
 * One line of a settings card: its title and the hint that says what it does at the left, its
 * control at the right. Rows share a `toggle-card`, divided by lines.
 *
 * @param title  The setting's name.
 * @param hint   What it does, below the title.
 * @param isNew  Marks a setting from a recent release (see `NEW_SETTINGS`).
 *
 * @example
 *   <SettingRow title={t("settings.language")} hint={t("settings.languageHint")}><Select … /></SettingRow>
 */
export function SettingRow({ title, hint, isNew = false, children }: { title: string; hint?: ReactNode; isNew?: boolean; children: ReactNode }) {
  return (
    <div className="toggle-row">
      <span>
        <strong>
          {title}
          {isNew && <NewChip />}
        </strong>
        {hint && <small>{hint}</small>}
      </span>
      {children}
    </div>
  );
}

/**
 * A few exclusive choices as a dropdown: a field with the current one and a chevron, which opens
 * a menu of all of them with the current one checked.
 *
 * @param options  The choices, in the menu's order.
 * @param label    The text of a choice, in the field and the menu.
 * @param name     The setting's name, for assistive technology.
 *
 * @example
 *   <Select name={t("settings.refresh")} options={[0, 5, 15]} value={5} label={(m) => `${m} min`} onChange={(m) => change({ refreshMinutes: m })} />
 */
export function Select<T extends string | number>({ name, options, value, label, onChange }: { name: string; options: readonly T[]; value: T; label: (option: T) => string; onChange: (option: T) => void }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  return (
    <>
      <button className="select-btn" aria-haspopup="menu" aria-expanded={at !== null} aria-label={`${name}: ${label(value)}`} onClick={(e) => setAt(e.currentTarget.getBoundingClientRect())}>
        <span>{label(value)}</span>
        <ChevronDown size={14} aria-hidden />
      </button>
      {at &&
        createPortal(
          <ContextMenu anchor={at} end entries={options.map((option) => ({ label: label(option), checked: option === value, onSelect: () => option !== value && onChange(option) }))} onClose={() => setAt(null)} />,
          document.body,
        )}
    </>
  );
}

/** The quiet mark of a setting that came with a recent release (see `NEW_SETTINGS`). */
export function NewChip() {
  return <span className="new-chip">{t("settings.new")}</span>;
}
