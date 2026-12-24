import { useCallback, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { copyPrivately } from "./own-editor";
import { describeEntries, type FileEntry } from "./remote-files";
import { IS_TAURI } from "./runtime";
import { t, tn } from "./i18n.ts";

let own: { entries: FileEntry[]; paths: Set<string> } | null = null;

/** The server files behind a drop, when they were dragged out of this window. */
export function ownDrop(paths: string[]): FileEntry[] | null {
  return own && paths.length > 0 && paths.every((path) => own!.paths.has(path)) ? own.entries : null;
}

const fingerprint = (entries: FileEntry[]) => entries.map(({ path, size, modifiedUnixSeconds }) => `${path}\0${size}\0${modifiedUnixSeconds}`).join("\n");

/**
 * Drags server files into another program. The system needs real files, so they
 * are copied first. A copy that takes longer than the user holds the button
 * waits for a second drag of the same files.
 */
export function useDragOut({ sessionId, notify, report }: { sessionId: string | null; notify: (notice: string) => void; report: (error: string) => void }) {
  const held = useRef(false);
  const ready = useRef<{ key: string; folder: string; paths: string[] } | null>(null);
  const copying = useRef("");
  useEffect(() => {
    const release = () => { held.current = false; };
    window.addEventListener("mouseup", release, true);
    window.addEventListener("pointerup", release, true);
    return () => { window.removeEventListener("mouseup", release, true); window.removeEventListener("pointerup", release, true); };
  }, []);

  return useCallback(async (entries: FileEntry[]) => {
    if (!IS_TAURI || !sessionId || entries.length === 0) return;
    const key = `${sessionId}\n${fingerprint(entries)}`;
    held.current = true;
    if (copying.current === key) return;
    try {
      if (ready.current?.key !== key) {
        copying.current = key;
        const copied = await copyPrivately(sessionId, entries);
        const before = ready.current;
        ready.current = { key, ...copied };
        if (before) await invoke("private_folder_remove", { path: before.folder });
      }
      const { paths } = ready.current!;
      if (!held.current) return notify(tn(entries.length, "{entries} ready. Drag again to drop it in another program.", "{entries} ready. Drag again to drop them in another program.", { entries: describeEntries(entries) }));
      own = { entries, paths: new Set(paths) };
      await invoke("drag_out", { paths });
    } catch (error) {
      ready.current = null;
      report(t("The files could not be dragged: {what}", { what: error instanceof Error ? error.message : String(error) }));
    } finally {
      if (copying.current === key) copying.current = "";
    }
  }, [notify, report, sessionId]);
}
