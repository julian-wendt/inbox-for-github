import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useState } from "react";
import { moveAttribute, TABLE_ONLY, type AttributeOption, type CombinedAttribute } from "../attributes";
import { t, type MessageKey } from "../i18n";
import { SettingRow } from "./SettingRow";

/**
 * The attribute settings as a card: its title and hint, then one numbered list in one order for the
 * detail and the tables, reorderable by drag and drop or the arrows, and the detail's switch in each row; the tables switch theirs in their header.
 * Board fields show their name (and board, when given); built-in attributes their translated name.
 * The repository is left out: the detail never shows it, and the tables keep its stored place.
 *
 * @param list      The attributes in order, from `combineAttributes`.
 * @param options   From `attributeOptions`, for the names.
 * @param onChange  Called with the new list after a switch or a move.
 *
 * @example
 *   <AttributeList list={combined} options={options} onChange={(list) => change(splitAttributes(list))} />
 */
export function AttributeList({ list, options, onChange }: { list: CombinedAttribute[]; options: AttributeOption[]; onChange: (list: CombinedAttribute[]) => void }) {
  const [dragged, setDragged] = useState<string | null>(null);
  const flip = (key: string, on: boolean) => onChange(list.map((x) => (x.key === key ? { ...x, detail: on } : x)));
  const shown = list.filter((a) => a.key !== TABLE_ONLY);
  return (
    <div className="toggle-card">
      <SettingRow title={t("settings.attributesAll")} hint={t("settings.attributesAllHint")}>
        {null}
      </SettingRow>
      <ol className="attribute-list">
        {shown.map((a, i) => {
          const option = options.find((o) => o.key === a.key)!;
          const name = option.field ? option.name : t(`attr.${a.key}` as MessageKey);
          const prev = shown[i - 1];
          const next = shown[i + 1];
          return (
            <li
              key={a.key}
              className={`attribute-row${dragged && dragged !== a.key ? " droppable" : ""}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                setDragged(a.key);
              }}
              onDragEnd={() => setDragged(null)}
              onDragOver={(e) => dragged && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged) onChange(moveAttribute(list, dragged, a.key));
                setDragged(null);
              }}
            >
              <span className="attribute-number">{i + 1}</span>
              <span className="attribute-name">
                {name}
                {option.board && <small>{option.board}</small>}
              </span>
              <GripVertical size={14} className="attribute-grip" aria-hidden />
              <button className="icon-btn" disabled={!prev} onClick={() => prev && onChange(moveAttribute(list, a.key, prev.key))} title={t("settings.attributes.up")} aria-label={`${name} · ${t("settings.attributes.up")}`}>
                <ArrowUp size={14} />
              </button>
              <button className="icon-btn" disabled={!next} onClick={() => next && onChange(moveAttribute(list, next.key, a.key))} title={t("settings.attributes.down")} aria-label={`${name} · ${t("settings.attributes.down")}`}>
                <ArrowDown size={14} />
              </button>
              <input type="checkbox" className="switch" checked={a.detail} onChange={(e) => flip(a.key, e.target.checked)} aria-label={`${name} · ${t("settings.attributes.detail")}`} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
