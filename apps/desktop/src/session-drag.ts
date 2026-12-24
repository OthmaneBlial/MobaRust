import type { PointerEvent as ReactPointerEvent } from "react";
import { followPointer } from "./pointer-drag";

export type SessionDrop = { kind: "folder"; path: string } | { kind: "session"; id: string; after: boolean };

/** Moves a session with the pointer. */
export function startSessionDrag(event: ReactPointerEvent<HTMLElement>, onDrop: (id: string, drop: SessionDrop) => void): void {
  const list = event.currentTarget;
  const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-session-id]") : null;
  if (!row || event.button !== 0 || event.pointerType === "touch") return;
  const id = row.dataset.sessionId!;
  const local = row.dataset.local;
  let marked: HTMLElement | null = null;
  const mark = (element: HTMLElement | null, position = "") => {
    marked?.removeAttribute("data-drop");
    marked = element;
    element?.setAttribute("data-drop", position);
  };
  followPointer<SessionDrop>(event, {
    start: () => list.classList.add("dragging-session"),
    move: ({ clientX, clientY }) => {
      const edges = list.getBoundingClientRect();
      if (clientY < edges.top + 24) list.scrollTop -= 12;
      else if (clientY > edges.bottom - 24) list.scrollTop += 12;
      const over = document.elementFromPoint(clientX, clientY);
      const session = over?.closest<HTMLElement>("[data-session-id]");
      const folder = over?.closest<HTMLElement>("[data-folder]");
      if (session && list.contains(session) && session.dataset.sessionId !== id && session.dataset.local === local) {
        const bounds = session.getBoundingClientRect();
        const after = clientY > bounds.top + bounds.height / 2;
        mark(session, after ? "after" : "before");
        return { kind: "session", id: session.dataset.sessionId!, after };
      }
      if (folder && list.contains(folder) && !local) {
        mark(folder, "into");
        return { kind: "folder", path: folder.dataset.folder! };
      }
      mark(null);
      return null;
    },
    end: () => {
      list.classList.remove("dragging-session");
      mark(null);
    },
    drop: (target) => onDrop(id, target),
  });
}
