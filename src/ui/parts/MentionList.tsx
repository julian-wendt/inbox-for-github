import { Users } from "lucide-react";
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type RefObject } from "react";
import { t } from "../i18n";
import type { Candidate } from "../mentionPicker";
import { menuPosition } from "../menuPosition";
import { Avatar } from "./Avatar";

/**
 * The names offered while typing `@` in a comment box: a menu hanging from the caret, below it,
 * or above where the window ends. It does not take the keyboard; the field keeps typing and hands
 * ↑/↓, Enter, Tab and Escape over by moving `active` and calling `onPick` or closing it. The field
 * points screen readers at it with `aria-controls` and `aria-activedescendant`, built from `id`.
 *
 * @param field      The text field the caret is in; the menu follows it when the pane scrolls.
 * @param caret      The caret's offset in the field, where the menu hangs.
 * @param id         The list's id; option i is `${id}-${i}`.
 * @param matches    The candidates to show, top to bottom.
 * @param active     The highlighted row.
 * @param avatars    Avatar URLs per login, as the item has them.
 * @param onPick     Called with the clicked candidate.
 *
 * @example
 *   <MentionList field={fieldRef} caret={9} id={listId} matches={matches} active={0} avatars={item.avatars} onPick={insert} />
 */
export function MentionList(props: { field: RefObject<HTMLTextAreaElement | null>; caret: number; id: string; matches: Candidate[]; active: number; avatars: Record<string, string>; onPick: (c: Candidate) => void }) {
  const { field, caret, id, matches, active, avatars, onPick } = props;
  const root = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [moved, onMove] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, []);

  useLayoutEffect(() => {
    const menu = root.current;
    if (!menu || !field.current) return;
    const token = (name: string) => parseFloat(getComputedStyle(menu).getPropertyValue(name));
    setPos(menuPosition(menu.getBoundingClientRect(), { anchor: caretBox(field.current, caret) }, { width: window.innerWidth, height: window.innerHeight }, token("--pop-gap"), token("--window-margin")));
  }, [field, caret, matches.length, moved]);

  return (
    <div ref={root} id={id} className="context-menu" role="listbox" aria-label={t("reply.mentionList")} style={{ left: pos.x, top: pos.y }}>
      {matches.map((c, i) => (
        <button key={c.handle} id={`${id}-${i}`} role="option" aria-selected={i === active} className={`menu-row${i === active ? " active" : ""}`} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(c)}>
          <span className="menu-icon">{c.team ? <Users size={14} /> : <Avatar login={c.handle} src={avatars[c.handle]} size={18} />}</span>
          <span className="menu-label">{c.handle}</span>
        </button>
      ))}
    </div>
  );
}

/** The box of the caret at `index` in the field, in viewport pixels, measured on a hidden copy of the whole text, so lines wrap as in the field. */
function caretBox(field: HTMLTextAreaElement, index: number): { left: number; right: number; top: number; bottom: number } {
  const style = getComputedStyle(field);
  const copy = document.createElement("div");
  for (const name of style) copy.style.setProperty(name, style.getPropertyValue(name));
  Object.assign(copy.style, { position: "fixed", visibility: "hidden", top: "0", left: "0", height: "auto", overflow: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word" });
  copy.textContent = field.value.slice(0, index);
  const mark = copy.appendChild(document.createElement("span"));
  mark.textContent = field.value.slice(index) || ".";
  document.body.appendChild(copy);
  const box = field.getBoundingClientRect();
  const base = copy.getBoundingClientRect();
  const first = mark.getClientRects()[0];
  const left = box.left + first.left - base.left - field.scrollLeft;
  const top = box.top + first.top - base.top - field.scrollTop;
  const bottom = top + first.height;
  copy.remove();
  return { left, right: left, top, bottom };
}
