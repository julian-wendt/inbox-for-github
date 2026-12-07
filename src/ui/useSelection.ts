import { useCallback, useEffect, useState } from "react";

/**
 * Keeps one id selected within an ordered list that changes under it.
 *
 * When the selected id leaves the list (e.g. an item moved to another bucket after a status
 * change), the item that took its place is selected, so working through a list never jumps back
 * to the top. That successor is chosen in the same render the list changes in, so whatever shows
 * the selection (the detail, its pop-up) never sees a frame without one.
 *
 * An id chosen with `select` stays wanted until it is in the list, since the caller's list may be
 * a render behind (a restored item is still on its way back); the successor stands in meanwhile.
 *
 * @param ids     The selectable ids in order.
 * @param header  Ids that only head a group (e.g. "bar:…"); a vanished item is followed by the
 *                next item, not by a header, so an open detail stays open.
 * @param parked  Headers of groups set aside (e.g. the inbox's Done bar); a vanished item is followed
 *                by the item before such a group rather than by one inside it.
 * @returns The selected id, moves by offset (`move(1)` = next) or to a given id, `select(null)`
 *   to select nothing until the next move or click, and `replaced`: true in the render where the
 *   selected id is a successor standing in for one that left the list.
 */
export function useSelection(ids: string[], header: (id: string) => boolean = () => false, parked: (id: string) => boolean = () => false) {
  const [chosen, setChosen] = useState<{ id: string | null; index: number; none?: boolean; wanted?: boolean }>({ id: ids[0] ?? null, index: 0 });
  const found = chosen.id ? ids.indexOf(chosen.id) : -1;
  const selected = chosen.none ? null : found >= 0 ? chosen.id : successor(ids, chosen, header, parked);

  // Remembers where the selection sits, so the next change of the list finds its successor.
  useEffect(() => {
    const index = selected ? ids.indexOf(selected) : -1;
    if (chosen.none || (chosen.wanted && found < 0) || (selected === chosen.id && !chosen.wanted && (index < 0 || index === chosen.index))) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- bookkeeping only; what renders is derived above
    setChosen({ id: selected, index: index >= 0 ? index : chosen.index });
  }, [ids, selected, chosen, found]);

  const select = useCallback(
    (id: string | null) => setChosen((current) => (id ? { id, index: Math.max(0, ids.indexOf(id)), wanted: true } : { id: null, index: current.index, none: true })),
    [ids],
  );

  const move = useCallback(
    (offset: number) => {
      if (ids.length === 0) return;
      const index = selected ? ids.indexOf(selected) : -1;
      // After selecting nothing, the first move picks up where the selection was.
      const next = chosen.none ? Math.min(chosen.index, ids.length - 1) : Math.max(0, Math.min(ids.length - 1, index + offset));
      setChosen({ id: ids[next], index: next });
    },
    [ids, selected, chosen],
  );

  // A wanted id on its way back is not a vanished one: nothing left the list.
  const replaced = !chosen.none && !chosen.wanted && found < 0 && selected !== null;
  return { selected, select, move, replaced };
}

/** What takes a vanished selection's place: the id now at its index, or for an item the nearest item from there outside a parked group. */
export function successor(ids: string[], chosen: { id: string | null; index: number }, header: (id: string) => boolean, parked: (id: string) => boolean = () => false): string | null {
  const start = Math.min(chosen.index, ids.length - 1);
  if (start < 0) return null;
  if (!chosen.id || header(chosen.id)) return ids[start];
  let inParked = false;
  const open = ids.map((id) => (header(id) ? ((inParked = parked(id)), false) : !inParked));
  const after = ids.find((_, i) => i >= start && open[i]);
  const before = ids.slice(0, start).reverse().find((_, i) => open[start - 1 - i]);
  return after ?? before ?? ids[start];
}
