import { findLayoutPath, layoutTerminalIds, removeLayoutNode, replaceLayoutNode, type SplitAxis, type TerminalLayoutNode } from "./terminal-layout.ts";

/** What the terminal area shows, and the splits that come back with one of their tabs. */
export type TabLayouts = { shown: TerminalLayoutNode; parked: TerminalLayoutNode[] };

const pane = (terminalId: string): TerminalLayoutNode => ({ kind: "pane", terminalId });
const has = (node: TerminalLayoutNode, id: string) => layoutTerminalIds(node).includes(id);
const splitsOnly = (nodes: Array<TerminalLayoutNode | null>) => nodes.filter((node): node is TerminalLayoutNode => node?.kind === "split");

export const singleTab = (id: string): TabLayouts => ({ shown: pane(id), parked: [] });

/** Shows a tab together with the panes it shares the area with. */
export function showTab(layouts: TabLayouts, id: string): TabLayouts {
  if (has(layouts.shown, id)) return layouts;
  const found = layouts.parked.find((node) => has(node, id));
  return { shown: found ?? pane(id), parked: splitsOnly([...layouts.parked.filter((node) => node !== found), layouts.shown]) };
}

/** Takes a tab out of every split. `next` is shown when nothing else is left. */
export function removeTab({ shown, parked }: TabLayouts, id: string, next: string): TabLayouts {
  const left = removeLayoutNode(shown, id);
  const layouts = { shown: left ?? pane(""), parked: splitsOnly(parked.map((node) => removeLayoutNode(node, id))) };
  return left ? layouts : showTab(layouts, next);
}

/** A tab takes the place of another one, wherever that is. */
export function replaceTab({ shown, parked }: TabLayouts, from: string, to: string): TabLayouts {
  const swap = (node: TerminalLayoutNode) => {
    const path = findLayoutPath(node, from);
    return path ? replaceLayoutNode(node, path, pane(to)) : node;
  };
  return { shown: swap(shown), parked: parked.map(swap) };
}

/** Puts a tab next to a pane that is on screen. It leaves the split it was in. */
export function joinTab(layouts: TabLayouts, id: string, beside: string, direction: SplitAxis, before = false): TabLayouts {
  if (id === beside || !has(layouts.shown, beside)) return layouts;
  const { shown, parked } = removeTab(layouts, id, beside);
  const [first, second] = before ? [pane(id), pane(beside)] : [pane(beside), pane(id)];
  return { shown: replaceLayoutNode(shown, findLayoutPath(shown, beside)!, { kind: "split", direction, ratio: 50, first, second }), parked };
}

/** A pane becomes a tab of its own; the others stay together. */
export function leaveSplit(layouts: TabLayouts, id: string): TabLayouts {
  const without = removeTab(layouts, id, id);
  return showTab(without, id);
}

/** The other tabs that share the area with this one. */
export function neighborsOf({ shown, parked }: TabLayouts, id: string): string[] {
  const node = [shown, ...parked].find((candidate) => has(candidate, id));
  return node ? layoutTerminalIds(node).filter((other) => other !== id) : [];
}

export const MAX_GRID = 9;

/** Panes of the same size: one row up to three, then two or three rows. */
export function gridOf(ids: string[]): TerminalLayoutNode {
  const line = (nodes: TerminalLayoutNode[], direction: SplitAxis): TerminalLayoutNode => nodes.length === 1
    ? nodes[0]
    : { kind: "split", direction, ratio: 100 / nodes.length, first: nodes[0], second: line(nodes.slice(1), direction) };
  const columns = ids.length <= 3 ? ids.length : Math.ceil(Math.sqrt(ids.length));
  const rows: TerminalLayoutNode[] = [];
  for (let start = 0; start < ids.length; start += columns) rows.push(line(ids.slice(start, start + columns).map(pane), "right"));
  return line(rows, "down");
}

/** Shows these tabs side by side. Splits they were in keep their other panes. */
export function showGrid(layouts: TabLayouts, ids: string[]): TabLayouts {
  const rest = ids.reduce((current, id) => removeTab(current, id, ""), layouts);
  return { shown: gridOf(ids), parked: splitsOnly([...rest.parked, rest.shown]) };
}
