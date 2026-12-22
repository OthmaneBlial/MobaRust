import type { PointerEvent as ReactPointerEvent } from "react";

export type SessionDrop = { kind: "folder"; path: string } | { kind: "session"; id: string; after: boolean };

/**
 * Moves a session with the pointer. HTML drag and drop is not used because the
 * desktop runtime keeps it for files dropped from the system.
 */
export function startSessionDrag(event: ReactPointerEvent<HTMLElement>, onDrop: (id: string, drop: SessionDrop) => void): void {
  const list = event.currentTarget;
  const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-session-id]") : null;
  if (!row || event.button !== 0 || event.pointerType === "touch") return;
  const id = row.dataset.sessionId!;
  const local = row.dataset.local;
  const { clientX, clientY } = event;
  let dragging = false;
  let marked: HTMLElement | null = null;
  let drop: SessionDrop | null = null;

  const mark = (element: HTMLElement | null, position = "") => {
    marked?.removeAttribute("data-drop");
    marked = element;
    element?.setAttribute("data-drop", position);
  };
  const move = (moveEvent: PointerEvent) => {
    if (!dragging && Math.hypot(moveEvent.clientX - clientX, moveEvent.clientY - clientY) < 6) return;
    if (!dragging) {
      dragging = true;
      list.classList.add("dragging-session");
    }
    moveEvent.preventDefault();
    const edges = list.getBoundingClientRect();
    if (moveEvent.clientY < edges.top + 24) list.scrollTop -= 12;
    else if (moveEvent.clientY > edges.bottom - 24) list.scrollTop += 12;
    const over = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
    const session = over?.closest<HTMLElement>("[data-session-id]");
    const folder = over?.closest<HTMLElement>("[data-folder]");
    drop = null;
    if (session && list.contains(session) && session.dataset.sessionId !== id && session.dataset.local === local) {
      const bounds = session.getBoundingClientRect();
      const after = moveEvent.clientY > bounds.top + bounds.height / 2;
      drop = { kind: "session", id: session.dataset.sessionId!, after };
      mark(session, after ? "after" : "before");
    } else if (folder && list.contains(folder) && !local) {
      drop = { kind: "folder", path: folder.dataset.folder! };
      mark(folder, "into");
    } else mark(null);
  };
  const finish = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", finish);
    window.removeEventListener("keydown", cancel, true);
    list.classList.remove("dragging-session");
    mark(null);
    if (!dragging) return;
    // Releasing the button also clicks the row, which would open the session.
    const swallow = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
    window.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", swallow, true));
  };
  const up = () => {
    const target = drop;
    finish();
    if (target) onDrop(id, target);
  };
  const cancel = (key: KeyboardEvent) => {
    if (key.key !== "Escape" || !dragging) return;
    key.preventDefault();
    key.stopPropagation();
    drop = null;
    finish();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", finish);
  window.addEventListener("keydown", cancel, true);
}
