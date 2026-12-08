export type SplitAxis = "right" | "down";
export type ArrowDirection = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";

export type TerminalLayoutNode =
  | { kind: "pane"; terminalId: string }
  | { kind: "split"; direction: SplitAxis; ratio: number; first: TerminalLayoutNode; second: TerminalLayoutNode };

type SplitPathPart = "first" | "second";
export type SplitPath = SplitPathPart[];

export function layoutTerminalIds(node: TerminalLayoutNode): string[] {
  return node.kind === "pane" ? [node.terminalId] : [...layoutTerminalIds(node.first), ...layoutTerminalIds(node.second)];
}

export function findLayoutPath(node: TerminalLayoutNode, terminalId: string, path: SplitPath = []): SplitPath | null {
  if (node.kind === "pane") return node.terminalId === terminalId ? path : null;
  return findLayoutPath(node.first, terminalId, [...path, "first"]) ?? findLayoutPath(node.second, terminalId, [...path, "second"]);
}

export function replaceLayoutNode(node: TerminalLayoutNode, path: SplitPath, replacement: TerminalLayoutNode): TerminalLayoutNode {
  if (path.length === 0) return replacement;
  if (node.kind === "pane") return node;
  const [head, ...rest] = path;
  return head === "first"
    ? { ...node, first: replaceLayoutNode(node.first, rest, replacement) }
    : { ...node, second: replaceLayoutNode(node.second, rest, replacement) };
}

export function updateLayoutRatio(node: TerminalLayoutNode, path: SplitPath, ratio: number): TerminalLayoutNode {
  if (path.length === 0) return node.kind === "split" ? { ...node, ratio } : node;
  if (node.kind === "pane") return node;
  const [head, ...rest] = path;
  return head === "first"
    ? { ...node, first: updateLayoutRatio(node.first, rest, ratio) }
    : { ...node, second: updateLayoutRatio(node.second, rest, ratio) };
}

export function removeLayoutNode(node: TerminalLayoutNode, terminalId: string): TerminalLayoutNode | null {
  if (node.kind === "pane") return node.terminalId === terminalId ? null : node;
  const first = removeLayoutNode(node.first, terminalId);
  const second = removeLayoutNode(node.second, terminalId);
  if (!first) return second;
  if (!second) return first;
  return { ...node, first, second };
}

export type PaneBounds = { left: number; top: number; width: number; height: number };

/** Every pane's rectangle, in percent of the terminal area. */
export function paneBounds(node: TerminalLayoutNode, area: PaneBounds = { left: 0, top: 0, width: 100, height: 100 }): Map<string, PaneBounds> {
  if (node.kind === "pane") return new Map([[node.terminalId, area]]);
  const { left, top, width, height } = area;
  const share = node.ratio / 100;
  const [first, second] = node.direction === "right"
    ? [{ ...area, width: width * share }, { ...area, left: left + width * share, width: width * (1 - share) }]
    : [{ ...area, height: height * share }, { ...area, top: top + height * share, height: height * (1 - share) }];
  return new Map([...paneBounds(node.first, first), ...paneBounds(node.second, second)]);
}

/** The pane touching this one on the arrow's side; the longest shared edge wins. */
export function neighborPane(node: TerminalLayoutNode, terminalId: string, arrow: ArrowDirection): string | null {
  const bounds = paneBounds(node);
  const from = bounds.get(terminalId);
  if (!from) return null;
  const horizontal = arrow === "ArrowLeft" || arrow === "ArrowRight";
  const forward = arrow === "ArrowRight" || arrow === "ArrowDown";
  const start = (area: PaneBounds) => horizontal ? area.left : area.top;
  const end = (area: PaneBounds) => horizontal ? area.left + area.width : area.top + area.height;
  let best: string | null = null;
  let longest = 0.01;
  for (const [id, area] of bounds) {
    if (id === terminalId || Math.abs(forward ? start(area) - end(from) : end(area) - start(from)) > 0.01) continue;
    const shared = horizontal
      ? Math.min(area.top + area.height, from.top + from.height) - Math.max(area.top, from.top)
      : Math.min(area.left + area.width, from.left + from.width) - Math.max(area.left, from.left);
    if (shared > longest) [best, longest] = [id, shared];
  }
  return best;
}

/** Move the closest divider on the arrow's axis by 5% in the arrow's direction. */
export function resizePane(node: TerminalLayoutNode, terminalId: string, arrow: ArrowDirection): TerminalLayoutNode {
  const axis: SplitAxis = arrow === "ArrowLeft" || arrow === "ArrowRight" ? "right" : "down";
  const path = findLayoutPath(node, terminalId);
  for (let depth = (path?.length ?? 0) - 1; depth >= 0; depth -= 1) {
    const ancestorPath = path!.slice(0, depth);
    const ancestor = ancestorPath.reduce<TerminalLayoutNode>((current, part) => current.kind === "split" ? current[part] : current, node);
    if (ancestor.kind !== "split" || ancestor.direction !== axis) continue;
    const step = arrow === "ArrowRight" || arrow === "ArrowDown" ? 5 : -5;
    return updateLayoutRatio(node, ancestorPath, Math.max(20, Math.min(80, ancestor.ratio + step)));
  }
  return node;
}

/** Trade places with the next pane. */
export function swapWithNextPane(node: TerminalLayoutNode, terminalId: string): TerminalLayoutNode {
  const ids = layoutTerminalIds(node);
  const index = ids.indexOf(terminalId);
  if (index < 0 || ids.length < 2) return node;
  const other = ids[(index + 1) % ids.length];
  const swap = (current: TerminalLayoutNode): TerminalLayoutNode => current.kind === "split"
    ? { ...current, first: swap(current.first), second: swap(current.second) }
    : { kind: "pane", terminalId: current.terminalId === terminalId ? other : current.terminalId === other ? terminalId : current.terminalId };
  return swap(node);
}
