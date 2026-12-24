import type { PointerEvent as ReactPointerEvent } from "react";
import { followPointer } from "./pointer-drag.ts";

export type SessionDrop = { kind: "folder"; path: string } | { kind: "session"; id: string; after: boolean };

export type FolderDrop =
  | { kind: "folder"; path: string }
  | { kind: "reorder"; target: string; after: boolean }
  | { kind: "root" };

const CONFIG_GROUP = "/ssh-config";
const UNFILED_FOLDER = "Unfiled";

function isInFolder(folder: string, parent: string): boolean {
  return folder === parent || folder.startsWith(`${parent}/`);
}

function isMovableFolder(path: string): boolean {
  return Boolean(path) && path !== CONFIG_GROUP && path !== UNFILED_FOLDER;
}

export function folderParent(path: string): string | null {
  const slash = path.lastIndexOf("/");
  return slash >= 0 ? path.slice(0, slash) : null;
}

/**
 * Returns whether folder `from` can be reordered immediately before/after `target`.
 */
export function canReorderFolder(from: string, target: string): boolean {
  if (!isMovableFolder(from)) return false;
  if (!target || target === CONFIG_GROUP) return false;
  return !isInFolder(target, from);
}

/**
 * Returns the new path when dragging folder `from` onto `target` (`null` for root),
 * or `null` when the move is invalid or a no-op.
 */
export function folderDropPath(from: string, target: string | null): string | null {
  if (!isMovableFolder(from)) return null;
  const name = from.split("/").pop();
  if (!name) return null;
  if (target === null) return from.includes("/") ? name : null;
  if (!isMovableFolder(target)) return null;
  if (isInFolder(target, from)) return null;
  const next = `${target}/${name}`;
  return next === from ? null : next;
}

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

/** Moves a folder onto another folder or back to the root of the session list. */
export function startFolderDrag(
  event: ReactPointerEvent<HTMLElement>,
  folderOfSession: (id: string) => string | undefined,
  onDrop: (from: string, drop: FolderDrop) => void,
): void {
  const list = event.currentTarget;
  const target = event.target instanceof Element ? event.target : null;
  if (!target || target.closest(".folder-open-all") || target.closest("[data-session-id]")) return;
  const heading = target.closest<HTMLElement>("[data-folder]");
  if (!heading || !list.contains(heading) || event.button !== 0 || event.pointerType === "touch") return;
  const from = heading.dataset.folder ?? "";
  if (!isMovableFolder(from)) return;

  let marked: HTMLElement | null = null;
  const mark = (element: HTMLElement | null, position = "") => {
    marked?.removeAttribute("data-drop");
    marked = element;
    element?.setAttribute("data-drop", position);
  };
  const findFolderHeading = (path: string): HTMLElement | null => {
    for (const element of list.querySelectorAll<HTMLElement>("[data-folder]")) {
      if (element.dataset.folder === path) return element;
    }
    return null;
  };

  followPointer<FolderDrop>(event, {
    start: () => list.classList.add("dragging-session"),
    move: ({ clientX, clientY }) => {
      const edges = list.getBoundingClientRect();
      if (clientY < edges.top + 24) list.scrollTop -= 12;
      else if (clientY > edges.bottom - 24) list.scrollTop += 12;
      const over = document.elementFromPoint(clientX, clientY);
      if (!over || !list.contains(over)) {
        mark(null);
        return null;
      }

      const overFolder = over.closest<HTMLElement>("[data-folder]");
      if (overFolder && list.contains(overFolder)) {
        const dest = overFolder.dataset.folder ?? "";
        const bounds = overFolder.getBoundingClientRect();
        const relY = bounds.height > 0 ? (clientY - bounds.top) / bounds.height : 0.5;
        if (relY < 0.3 || relY > 0.7) {
          if (canReorderFolder(from, dest)) {
            const after = relY > 0.7;
            mark(overFolder, after ? "after" : "before");
            return { kind: "reorder", target: dest, after };
          }
          mark(null);
          return null;
        }
        if (folderDropPath(from, dest)) {
          mark(overFolder, "into");
          return { kind: "folder", path: dest };
        }
        mark(null);
        return null;
      }

      const overSession = over.closest<HTMLElement>("[data-session-id]");
      if (overSession && list.contains(overSession)) {
        if (overSession.dataset.local) {
          mark(null);
          return null;
        }
        const dest = folderOfSession(overSession.dataset.sessionId ?? "");
        if (dest && folderDropPath(from, dest)) {
          mark(findFolderHeading(dest) ?? overSession, "into");
          return { kind: "folder", path: dest };
        }
        mark(null);
        return null;
      }

      if (folderDropPath(from, null)) {
        mark(list, "root");
        return { kind: "root" };
      }
      mark(null);
      return null;
    },
    end: () => {
      list.classList.remove("dragging-session");
      mark(null);
    },
    drop: (drop) => onDrop(from, drop),
  });
}
