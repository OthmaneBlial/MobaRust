import type { PointerEvent as ReactPointerEvent } from "react";
import { followPointer } from "./pointer-drag";
import type { SplitAxis } from "./terminal-layout";
import { rightToLeft } from "./i18n.ts";

export type TabDrop = { kind: "tab"; id: string; after: boolean } | { kind: "pane"; id: string; direction: SplitAxis; before: boolean };

/** Moves a tab in the strip, or puts it beside a pane at the edge closest to the pointer. */
export function startTabDrag(event: ReactPointerEvent<HTMLElement>, onDrop: (id: string, drop: TabDrop) => void): void {
  const tab = event.target instanceof Element && !event.target.closest(".terminal-tab-close") ? event.target.closest<HTMLElement>("[data-tab-id]") : null;
  if (!tab || event.button !== 0 || event.pointerType === "touch") return;
  const id = tab.dataset.tabId!;
  let marked: HTMLElement | null = null;
  const mark = (element: HTMLElement | null, side = "") => {
    marked?.removeAttribute("data-tab-drop");
    marked = element;
    element?.setAttribute("data-tab-drop", side);
  };
  followPointer<TabDrop>(event, {
    start: () => document.body.classList.add("dragging-tab"),
    move: ({ clientX, clientY }) => {
      const over = document.elementFromPoint(clientX, clientY);
      const other = over?.closest<HTMLElement>("[data-tab-id]");
      if (other && other.dataset.tabId !== id) {
        const { left, width } = other.getBoundingClientRect();
        const after = (clientX > left + width / 2) !== rightToLeft();
        mark(other, after ? "after" : "before");
        return { kind: "tab", id: other.dataset.tabId!, after };
      }
      const pane = over?.closest<HTMLElement>("[data-pane-id]");
      if (pane && pane.dataset.paneId !== id) {
        const bounds = pane.getBoundingClientRect();
        const [x, y] = [(clientX - bounds.left) / bounds.width, (clientY - bounds.top) / bounds.height];
        const sides = { left: x, right: 1 - x, top: y, bottom: 1 - y };
        const side = (Object.keys(sides) as Array<keyof typeof sides>).reduce((best, next) => sides[next] < sides[best] ? next : best);
        mark(pane, side);
        return { kind: "pane", id: pane.dataset.paneId!, direction: side === "left" || side === "right" ? "right" : "down", before: side === "left" || side === "top" };
      }
      mark(null);
      return null;
    },
    end: () => {
      document.body.classList.remove("dragging-tab");
      mark(null);
    },
    drop: (target) => onDrop(id, target),
  });
}
