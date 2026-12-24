import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { IS_TAURI } from "./runtime";
import type { SavedSession } from "./saved-session";
import type { DetachedSize, WorkspaceTerminal } from "./workspace-terminal";
import { t } from "./i18n.ts";

type SessionLogEvent = { terminalId: string; state: "writing" | "incomplete" | "closed" | "failed"; path: string; error: string | null };

/** A log that is not `open` failed, and `problem` says why. */
export type SessionLog = { path: string; open: boolean; problem: string | null };

/** The logs of open terminals, by native terminal id. */
export function useSessionLogs(onProblem: (message: string) => void) {
  const [logs, setLogs] = useState<ReadonlyMap<string, SessionLog>>(() => new Map());

  useEffect(() => {
    if (!IS_TAURI) return;
    const listening = listen<SessionLogEvent>("session-log://state", ({ payload }) => {
      setLogs((current) => {
        const next = new Map(current);
        if (payload.state === "closed") next.delete(payload.terminalId);
        else next.set(payload.terminalId, { path: payload.path, open: payload.state !== "failed", problem: payload.error });
        return next;
      });
      if (payload.state === "failed") onProblem(t("This session is no longer logged. {path}: {error}", { path: payload.path, error: payload.error }));
      else if (payload.error) onProblem(t("The session log {path} has a gap: {error}.", { path: payload.path, error: payload.error }));
    });
    return () => { void listening.then((stop) => stop()); };
  }, [onProblem]);

  /** `enabled` is the user's choice for this terminal; leave it out to follow the session and the settings. */
  const start = useCallback(async (terminal: WorkspaceTerminal, saved: SavedSession | undefined, terminalId: string, size: DetachedSize, enabled?: boolean) => {
    const request = terminal.reopen?.kind === "ssh" ? terminal.reopen.request : undefined;
    try {
      await invoke("session_log_start", { request: {
        terminalId,
        context: {
          session: saved?.name ?? terminal.label,
          folder: saved?.folder ?? "",
          host: saved?.hostname ?? request?.host ?? terminal.remoteHost ?? "localhost",
          user: saved?.username ?? request?.username ?? "",
          protocol: terminal.remoteProtocol?.toUpperCase() ?? "LOCAL",
        },
        columns: size.cols,
        rows: size.rows,
        enabled: enabled ?? saved?.options?.log ?? null,
        format: saved?.options?.log_format ?? null,
      } });
    } catch (error) {
      onProblem(t("The session log could not start. {error}", { error: String(error) }));
    }
  }, [onProblem]);

  const stop = useCallback((terminalId: string) => {
    void invoke("session_log_stop", { terminalId }).catch(() => undefined);
  }, []);

  const openFolder = useCallback((path?: string) => {
    void invoke("session_log_open_folder", { path: path ?? null }).catch((error) => onProblem(t("The log folder could not be opened. {error}", { error: String(error) })));
  }, [onProblem]);

  return { logs, start, stop, openFolder };
}
