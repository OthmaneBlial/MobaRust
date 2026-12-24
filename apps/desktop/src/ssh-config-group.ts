import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI } from "./runtime";
import type { SavedSession } from "./saved-session";
import { readUiPref, writeUiPref } from "./workspace-layout";
import { t } from "./i18n.ts";

const NO_SESSIONS: SavedSession[] = [];

/** The hosts of an SSH configuration file that the user chose. They are read again when the window comes back, and never saved. */
export function useSshConfigGroup(report: (error: string) => void) {
  const [path, setPath] = useState(() => readUiPref("sshConfigGroup") ?? "");
  const [sessions, setSessions] = useState(NO_SESSIONS);
  const read = useCallback(async (file: string) => (await invoke<{ imported: SavedSession[] }>("ssh_config_sessions", { path: file })).imported, []);
  useEffect(() => {
    if (!IS_TAURI || !path) return setSessions(NO_SESSIONS);
    let stopped = false;
    let known = "";
    const refresh = () => void read(path).then((found) => {
      const next = JSON.stringify(found);
      if (stopped || next === known) return;
      known = next;
      setSessions(found);
    }, (error) => { if (!stopped) report(t("The SSH config group could not be read: {error}", { error: String(error) })); });
    refresh();
    window.addEventListener("focus", refresh);
    return () => { stopped = true; window.removeEventListener("focus", refresh); };
  }, [path, read, report]);
  /** Checks a new file before it is used; an empty path hides the group. */
  const choose = useCallback(async (file: string) => {
    if (file) await read(file);
    writeUiPref("sshConfigGroup", file);
    setPath(file);
  }, [read]);
  return useMemo(() => ({ path, sessions, choose }), [choose, path, sessions]);
}
