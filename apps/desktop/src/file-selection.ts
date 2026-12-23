/** Which rows of a file list are chosen. `anchor` is where a range starts, `current` the row with the keyboard. */
export type Selection = { paths: ReadonlySet<string>; anchor: string | null; current: string | null };

export const NO_SELECTION: Selection = { paths: new Set(), anchor: null, current: null };

function range(order: string[], from: string, to: string): string[] {
  const first = order.indexOf(from);
  const last = order.indexOf(to);
  if (first < 0 || last < 0) return [to];
  return order.slice(Math.min(first, last), Math.max(first, last) + 1);
}

/** A click on a row: alone, with Cmd/Ctrl (`toggle`) or with Shift (`extend`). */
export function pick(order: string[], selection: Selection, path: string, how: { toggle?: boolean; extend?: boolean } = {}): Selection {
  if (how.extend) {
    const anchor = selection.anchor ?? selection.current ?? path;
    const kept = how.toggle ? selection.paths : [];
    return { paths: new Set([...kept, ...range(order, anchor, path)]), anchor: order.includes(anchor) ? anchor : path, current: path };
  }
  if (!how.toggle) return { paths: new Set([path]), anchor: path, current: path };
  const paths = new Set(selection.paths);
  if (!paths.delete(path)) paths.add(path);
  return { paths, anchor: path, current: path };
}

export function pickAll(order: string[], selection: Selection): Selection {
  return { paths: new Set(order), anchor: order[0] ?? null, current: selection.current ?? order[0] ?? null };
}

/** After a refresh or a filter: rows that are gone are no longer chosen. */
export function keepShown(order: string[], selection: Selection): Selection {
  const shown = new Set(order);
  const kept = [...selection.paths].filter((path) => shown.has(path));
  const known = (path: string | null) => path !== null && shown.has(path) ? path : null;
  const [anchor, current] = [known(selection.anchor), known(selection.current)];
  if (kept.length === selection.paths.size && anchor === selection.anchor && current === selection.current) return selection;
  return { paths: new Set(kept), anchor, current };
}

/** The row that a key leads to, or null when the key does not move. */
export function rowForKey(order: string[], current: string | null, key: string, page: number): string | null {
  if (order.length === 0) return null;
  const at = current === null ? -1 : order.indexOf(current);
  const target = key === "ArrowDown" ? at + 1 : key === "ArrowUp" ? (at < 0 ? 0 : at - 1)
    : key === "PageDown" ? at + page : key === "PageUp" ? at - page
      : key === "Home" ? 0 : key === "End" ? order.length - 1 : null;
  return target === null ? null : order[Math.max(0, Math.min(order.length - 1, target))];
}
