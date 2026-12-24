import { useCallback, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { describeEntries, type FileEntry, type LocalUploadPickerKind, type SshTransferEvent, type TransferProtocol } from "./remote-files";
import { remoteChildPath, remoteParentPath } from "./remote-path";
import { quoteRemotePromptPath } from "./remote-prompt";
import { IS_TAURI } from "./runtime";
import type { FileSettings } from "./settings-model";
import { confirmAction, openDialog, promptText } from "./text-prompt";
import { MAX_DROPPED_UPLOADS, normalizeDroppedUploadPaths } from "./transfer-input";
import { t } from "./i18n.ts";

/** "ask" always shows a dialog. Without a place the settings decide. */
export type DownloadPlace = "ask" | { folder: string };
export type Conflict = "refuse" | "overwrite" | "skip" | "rename" | "newer";
type CopyRequest = { remotePath: string; localPath: string; protocol: TransferProtocol; recursive: boolean; conflict: Conflict; verify: boolean; keepAttributes: boolean; sources?: string[] };
type Problem = { path: string; reason: string };

export const CONFLICT_LABELS: Record<Exclude<Conflict, "refuse">, string> = {
  overwrite: t("Replace them"),
  skip: t("Skip them"),
  rename: t("Keep both, with a number behind the new name"),
  newer: t("Replace only older files"),
};

const replaces = (conflict: Conflict) => conflict === "overwrite" || conflict === "newer";
const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
const firstNames = (names: string[]) => names.slice(0, 8).map((name) => `• ${quoteRemotePromptPath(name)}`).concat(names.length > 8 ? [t("… and {n} more", { n: names.length - 8 })] : []).join("\n");

/** One question for the whole batch. Closing it cancels the copy. */
export function chooseConflict(names: string[], place: string): Promise<Conflict | null> {
  const title = names.length === 1 ? t("This name is already in use") : t("{count} names are already in use", { count: names.length });
  return openDialog<Conflict>(title, (dialog, finish) => {
    // Fixed markup only; names are set as text below.
    dialog.innerHTML = '<form><div class="quick-connect-heading"><h2></h2></div><p class="text-prompt-label conflict-names"></p><fieldset class="conflict-choices"><legend>' + t("For files that exist") + '</legend></fieldset><div class="quick-connect-footer"><span>' + t("Applies to this copy, also inside folders") + '</span><div><button type="button" class="outline-button">' + t("Cancel") + '</button><button type="submit" class="primary-button">' + t("Continue") + '</button></div></div></form>';
    dialog.querySelector("h2")!.textContent = title;
    dialog.querySelector("p")!.textContent = `In ${place}:\n${firstNames(names)}`;
    const choices = dialog.querySelector("fieldset")!;
    for (const [value, text] of Object.entries(CONFLICT_LABELS)) {
      const label = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "conflict";
      radio.value = value;
      radio.checked = value === "skip";
      label.append(radio, ` ${text}`);
      choices.append(label);
    }
    dialog.querySelector("form")!.addEventListener("submit", (event) => {
      event.preventDefault();
      finish(choices.querySelector<HTMLInputElement>("input:checked")!.value as Conflict);
    });
    dialog.querySelector('button[type="button"]')!.addEventListener("click", () => finish(null));
    return { focus: () => choices.querySelector<HTMLInputElement>("input:checked")!.focus() };
  });
}

/** What the user can do with the files of one SSH session. */
export function useFileActions({ sessionId, sessionIdRef, path, entries, ready, settings, pin, reload, report, notify, confirmRisk }: {
  sessionId: string | null;
  sessionIdRef: { current: string | null };
  path: string;
  entries: FileEntry[];
  ready: boolean;
  settings: FileSettings;
  /** Returns a check that the same connection is still there. It tells the user when it is not. */
  pin: (sessionId: string) => () => boolean;
  reload: () => Promise<void>;
  report: (error: string | null) => void;
  notify: (notice: string | null) => void;
  /** A second question on servers that are marked for it. */
  confirmRisk: (what: string, accept: string) => Promise<boolean>;
}) {
  // Kept for "Retry": events carry no list of files.
  const requests = useRef(new Map<string, { command: string; request: CopyRequest }>());

  // New files show up by themselves in the folder they went to.
  const shown = useRef({ path, reload });
  useEffect(() => { shown.current = { path, reload }; });
  useEffect(() => {
    if (!IS_TAURI) return;
    const listening = listen<SshTransferEvent>("sftp://transfer", ({ payload }) => {
      if (payload.direction !== "upload" || !["completed", "failed"].includes(payload.state) || payload.terminalId !== sessionIdRef.current) return;
      if (requests.current.get(payload.transferId)?.request.remotePath === shown.current.path) void shown.current.reload();
    });
    return () => { void listening.then((stop) => stop(), () => {}); };
  }, [sessionIdRef]);

  /** `null` when the session is not usable. `still()` also covers a tab change while a dialog was open. */
  const begin = useCallback(() => {
    if (!sessionId) return null;
    const connected = pin(sessionId);
    if (!connected()) return null;
    return { terminalId: sessionId, still: () => connected() && sessionIdRef.current === sessionId };
  }, [pin, sessionId, sessionIdRef]);

  const start = useCallback(async (command: "ssh_download" | "ssh_upload", terminalId: string, request: CopyRequest) => {
    const { transferId } = await invoke<{ transferId: string }>(command, { terminalId, request });
    requests.current.set(transferId, { command, request });
    if (requests.current.size > 60) requests.current.delete(requests.current.keys().next().value!);
    report(null);
  }, [report]);

  const conflictFor = useCallback(async (names: string[], place: string): Promise<Conflict | null> => {
    if (settings.conflict !== "ask") return settings.conflict;
    // Nothing is in the way now. A file that appears meanwhile stops the copy.
    return names.length === 0 ? "refuse" : chooseConflict(names, place);
  }, [settings.conflict]);

  const download = useCallback(async (files: FileEntry[], protocol: TransferProtocol, place?: DownloadPlace) => {
    const session = begin();
    if (!session || files.length === 0) return;
    const common = { protocol, recursive: true, verify: settings.verify, keepAttributes: settings.keepAttributes };
    const ask = place === undefined ? settings.askDownloadFolder : place === "ask";
    try {
      const single = files.length === 1 && !files[0].isDirectory ? files[0] : null;
      if (single && ask) {
        const localPath = IS_TAURI
          ? await invoke<string | null>("local_pick_download_path", { kind: "file", suggestedName: single.name })
          : await promptText(t("Local destination path"), single.name);
        if (!localPath?.trim() || !session.still()) return;
        const taken = await invoke<string[]>("local_names_in_use", { folder: localPath.slice(0, -nameOf(localPath).length), names: [nameOf(localPath)] });
        const conflict = await conflictFor(taken, t("the chosen folder"));
        if (!conflict || !session.still()) return;
        await start("ssh_download", session.terminalId, { ...common, remotePath: single.path, localPath, conflict });
        return;
      }
      const folder = ask
        ? await invoke<string | null>("local_pick_folder", { title: t("Choose the folder for the download") })
        : typeof place === "object" ? place.folder : settings.downloadFolder ?? await invoke<string>("local_download_folder");
      if (!folder || !session.still()) return;
      const taken = await invoke<string[]>("local_names_in_use", { folder, names: files.map((entry) => entry.name) });
      const conflict = await conflictFor(taken, folder);
      if (!conflict || !session.still()) return;
      await start("ssh_download", session.terminalId, { ...common, remotePath: remoteParentPath(files[0].path), localPath: folder, conflict, sources: files.map((entry) => entry.path) });
    } catch (error) {
      report(t("The download could not start: {error}", { error: String(error) }));
    }
  }, [begin, conflictFor, report, settings, start]);

  const upload = useCallback(async (protocol: TransferProtocol, pickerKind: LocalUploadPickerKind = "files", given: string[] = []) => {
    const session = begin();
    if (!session) return;
    if (!ready) {
      report(t("Wait for remote files to load before uploading."));
      return;
    }
    let paths = normalizeDroppedUploadPaths(given);
    if (!paths) {
      report(t("Upload at most {limit} files and folders at a time.", { limit: MAX_DROPPED_UPLOADS.toLocaleString() }));
      return;
    }
    try {
      if (paths.length === 0 && IS_TAURI) paths = await invoke<string[]>("local_pick_upload_paths", { kind: pickerKind });
      if (paths.length === 0 || !session.still()) return;
      const existing = new Set(entries.map((entry) => entry.name));
      const conflict = await conflictFor(paths.map(nameOf).filter((name) => existing.has(name)), path === "." ? t("the home folder") : path);
      if (!conflict || !session.still()) return;
      if (replaces(conflict) && paths.some((name) => existing.has(nameOf(name))) && (!await confirmRisk(t("Files in {what} are replaced.", { what: path === "." ? t("the home folder") : path }), t("Replace")) || !session.still())) return;
      await start("ssh_upload", session.terminalId, { remotePath: path, localPath: paths[0].slice(0, -nameOf(paths[0]).length) || paths[0], protocol, recursive: true, conflict, verify: settings.verify, keepAttributes: settings.keepAttributes, sources: paths });
    } catch (error) {
      report(t("The upload could not start: {error}", { error: String(error) }));
    }
  }, [begin, confirmRisk, conflictFor, entries, path, ready, report, settings, start]);

  const retry = useCallback(async (transfer: SshTransferEvent) => {
    const known = requests.current.get(transfer.transferId);
    if (!known) {
      report(t("This copy is too old to repeat. Choose the files again."));
      return;
    }
    const connected = pin(transfer.terminalId);
    if (!connected()) return;
    // Files that arrived already are in the way now, so nothing-in-the-way no longer holds.
    const conflict = known.request.conflict === "refuse"
      ? await chooseConflict([nameOf(transfer.destination)], t("the destination"))
      : known.request.conflict;
    if (!conflict || !connected()) return;
    if (known.command === "ssh_upload" && replaces(conflict) && (!await confirmRisk(t("{destination} is replaced if it exists.", { destination: quoteRemotePromptPath(transfer.destination) }), t("Replace")) || !connected())) return;
    try {
      await start(known.command as "ssh_download" | "ssh_upload", transfer.terminalId, { ...known.request, conflict });
      notify(t("The copy starts again."));
    } catch (error) {
      report(t("The copy could not start again: {error}", { error: String(error) }));
    }
  }, [confirmRisk, notify, pin, report, start]);

  /** Runs a change on the server, then shows the folder as it is now. */
  const change = useCallback(async (command: string, args: Record<string, unknown>) => {
    try {
      const problems = await invoke<Problem[] | null>(command, args) ?? [];
      report(problems.length === 0 ? null : t("This did not work for {count}. {path}: {reason}", { count: problems.length, path: nameOf(problems[0].path), reason: problems[0].reason }));
    } catch (error) {
      report(String(error));
    }
    if (sessionIdRef.current === args.terminalId) await reload();
  }, [reload, report, sessionIdRef]);

  const createDirectory = useCallback(async () => {
    const session = begin();
    if (!session) return;
    const folder = await promptText(t("Remote folder path"), remoteChildPath(path, "new-folder"));
    if (!folder?.trim() || !session.still()) return;
    await change("ssh_create_remote_directory", { terminalId: session.terminalId, path: folder });
  }, [begin, change, path]);

  const rename = useCallback(async (entry: FileEntry) => {
    const session = begin();
    if (!session) return;
    const name = await promptText(t("New remote name or path for {path}", { path: quoteRemotePromptPath(entry.path) }), entry.name);
    if (!name?.trim() || !session.still()) return;
    const to = name.includes("/") ? name : remoteChildPath(remoteParentPath(entry.path), name);
    await change("ssh_rename_remote", { terminalId: session.terminalId, from: entry.path, to });
  }, [begin, change]);

  const move = useCallback(async (files: FileEntry[]) => {
    const session = begin();
    if (!session || files.length === 0) return;
    const folder = (await promptText(t("Move {files} to this folder", { files: describeEntries(files) }), path))?.trim();
    if (!folder || folder === path || !session.still()) return;
    await change("ssh_move_many", { terminalId: session.terminalId, paths: files.map((entry) => entry.path), folder: /^[/.]/.test(folder) ? folder : remoteChildPath(path, folder) });
  }, [begin, change, path]);

  const remove = useCallback(async (files: FileEntry[]) => {
    const session = begin();
    if (!session || files.length === 0) return;
    const notes = [
      files.some((entry) => entry.isDirectory) ? t("Folders are deleted with everything in them.") : "",
      files.some((entry) => entry.isSymlink) ? t("A link is removed itself; what it points to is kept.") : "",
      t("This cannot be undone."),
    ].filter(Boolean).join(" ");
    if (!await confirmAction(`${files.length === 1 ? quoteRemotePromptPath(files[0].path) : firstNames(files.map((entry) => entry.name))}\n\n${notes}`, t("Delete {files} from the server?", { files: describeEntries(files) }), t("Delete")) || !session.still()) return;
    if (!await confirmRisk(t("{files} will be deleted from the server.", { files: describeEntries(files) }), t("Delete")) || !session.still()) return;
    await change("ssh_delete_many", {
      terminalId: session.terminalId,
      entries: files.map(({ path, isDirectory, isSymlink, size, modifiedUnixSeconds }) => ({ path, isDirectory, isSymlink, size, modified: modifiedUnixSeconds ?? null })),
    });
  }, [begin, change, confirmRisk]);

  const setPermissions = useCallback(async (entry: FileEntry) => {
    const session = begin();
    if (!session) return;
    if (entry.isSymlink) {
      report(t("Select the link target explicitly to change its permissions."));
      return;
    }
    const current = entry.permissions == null ? "644" : (entry.permissions & 0o7777).toString(8).padStart(3, "0");
    const value = (await promptText(t("Set POSIX mode for {path} (octal 0000–7777)", { path: quoteRemotePromptPath(entry.path) }), current))?.trim();
    if (value === undefined || !session.still()) return;
    if (!/^[0-7]{3,4}$/.test(value)) {
      report(t("Permissions must be an octal mode with 3 or 4 digits, for example 640."));
      return;
    }
    if (!await confirmAction(t("Apply mode {value} to {path}?", { value, path: quoteRemotePromptPath(entry.path) })) || !session.still()) return;
    await change("ssh_set_remote_permissions", { terminalId: session.terminalId, path: entry.path, permissions: Number.parseInt(value, 8) });
  }, [begin, change, report]);

  const copyPaths = useCallback(async (files: FileEntry[]) => {
    const text = files.map((entry) => entry.path).join("\n");
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        notify(files.length === 1 ? t("Copied remote path {text}.", { text }) : t("Copied {count} remote paths.", { count: files.length }));
      } else {
        notify(null);
        await promptText(t("Copy remote path"), text, { multiline: true, readOnly: true });
      }
    } catch (error) {
      report(t("Remote path could not be copied: {error}", { error: String(error) }));
    }
  }, [notify, report]);

  return { download, upload, retry, createDirectory, rename, move, remove, setPermissions, copyPaths };
}
