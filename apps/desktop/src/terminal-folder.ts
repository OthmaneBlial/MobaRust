import type { Terminal } from "@xterm/xterm";
import { useCallback, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { t } from "./i18n.ts";

type FolderReport = { host: string; folder: string };
type TerminalFolder = { host: string | null; folder: string | null; elsewhere: boolean };

/** Reads `file://host/path`, which many shells send in OSC 7 with every prompt. */
export function parseFolderReport(data: string): FolderReport | null {
  const match = /^file:\/\/([^/]*)(\/.*)$/.exec(data);
  if (!match || data.length > 8192) return null;
  try {
    const folder = decodeURIComponent(match[2]);
    // eslint-disable-next-line no-control-regex
    return /[\x00-\x1f\x7f]/.test(folder) ? null : { host: match[1], folder };
  } catch {
    return null;
  }
}

/** A short name matches its full form, but two different full names never match. */
export function sameHost(first: string, second: string): boolean {
  const [a, b] = [first, second].map((name) => name.trim().toLowerCase().replace(/\.$/, ""));
  if (!a || !b) return false;
  return a === b || (a.includes(".") !== b.includes(".") && a.split(".")[0] === b.split(".")[0]);
}

const reports = new WeakMap<Terminal, FolderReport>();
const firstHosts = new WeakMap<Terminal, string>();
const listeners = new Set<(terminal: Terminal) => void>();

export function addFolderReports(terminal: Terminal): () => void {
  const osc = terminal.parser.registerOscHandler(7, (data) => {
    const report = parseFolderReport(data);
    if (report) {
      reports.set(terminal, report);
      if (!firstHosts.has(terminal)) firstHosts.set(terminal, report.host);
      listeners.forEach((listener) => listener(terminal));
    }
    return true;
  });
  return () => osc.dispose();
}

/** Where the shell of a local terminal is. A server the user went on to from there does not count. */
export function localFolder(terminal: Terminal | undefined): string | undefined {
  const report = terminal && reports.get(terminal);
  // On Windows some shells report folders in a form that Windows does not know.
  return report && report.host === firstHosts.get(terminal) && !navigator.platform.includes("Win") ? report.folder : undefined;
}

/** The folder a terminal reported last, with its computer when that is not the first one. */
export function shownFolder(terminal: Terminal | undefined): string | undefined {
  const report = terminal && reports.get(terminal);
  return report && (report.host === firstHosts.get(terminal) ? report.folder : `${report.host}:${report.folder}`);
}

export function watchFolders(notify: () => void): () => void {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}

/** Keeps the file list in the folder of the terminal, as long as the terminal is on this server. */
export function useTerminalFolder({ sessionId, terminalOf, ready, follow, path, navigate, notify }: {
  sessionId: string | null;
  terminalOf: () => Terminal | undefined;
  /** The file list is on screen and loaded. */
  ready: boolean;
  follow: boolean;
  path: string;
  navigate: (path: string) => void;
  notify: (notice: string) => void;
}) {
  const latest = useRef({ sessionId, terminalOf, ready, path, navigate });
  useEffect(() => { latest.current = { sessionId, terminalOf, ready, path, navigate }; });
  const hosts = useRef(new Map<string, string | null>());
  const last = useRef(new Map<string, string>());
  const asking = useRef(false);

  const ask = useCallback(async (terminalId: string) => {
    const answer = await invoke<TerminalFolder>("ssh_terminal_folder", { terminalId });
    hosts.current.set(terminalId, answer.host);
    return answer;
  }, []);

  /** `null` when the terminal is on another host or the folder is not known. */
  const find = useCallback(async (terminalId: string): Promise<string | null> => {
    const terminal = latest.current.terminalOf();
    const report = terminal && reports.get(terminal);
    if (report?.host) {
      const host = hosts.current.has(terminalId) ? hosts.current.get(terminalId) : (await ask(terminalId)).host;
      return host && sameHost(report.host, host) ? report.folder : null;
    }
    const answer = await ask(terminalId);
    return answer.elsewhere ? null : answer.folder;
  }, [ask]);

  const check = useCallback(async () => {
    const terminalId = latest.current.sessionId;
    if (!terminalId || !latest.current.ready || asking.current) return;
    asking.current = true;
    try {
      const folder = await find(terminalId);
      // Only a change of the terminal moves the list, so the user can look elsewhere meanwhile.
      if (!folder || folder === last.current.get(terminalId) || latest.current.sessionId !== terminalId) return;
      last.current.set(terminalId, folder);
      if (latest.current.ready && folder !== latest.current.path) latest.current.navigate(folder);
    } catch {
      // The server runs no commands. The shell can still report its folder.
    } finally {
      asking.current = false;
    }
  }, [find]);

  useEffect(() => {
    if (!sessionId || !ready || !follow) return;
    const terminal = latest.current.terminalOf();
    if (!terminal) return;
    let timer = 0;
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(() => void check(), 400); };
    if (!last.current.has(sessionId)) void check();
    const typed = terminal.onData((data) => { if (data.includes("\r") && !reports.get(terminal)?.host) later(); });
    const reported = (source: Terminal) => { if (source === terminal) void check(); };
    listeners.add(reported);
    return () => { window.clearTimeout(timer); typed.dispose(); listeners.delete(reported); };
  }, [check, follow, ready, sessionId]);

  return useCallback(async () => {
    const terminalId = latest.current.sessionId;
    if (!terminalId) return;
    const folder = await find(terminalId).catch(() => null);
    if (latest.current.sessionId !== terminalId) return;
    if (!folder) return notify(t("The folder of this terminal is not known. It may be on another host, or its shell does not report the folder."));
    last.current.set(terminalId, folder);
    latest.current.navigate(folder);
  }, [find, notify]);
}
