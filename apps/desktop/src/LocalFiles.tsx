import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, CircleX, FolderPlus, House, RefreshCw } from "lucide-react";
import { FileList } from "./FileList";
import { NO_SELECTION, type Selection } from "./file-selection";
import { formatBytes } from "./format";
import type { MenuItem } from "./Menu";
import { PathField } from "./PathField";
import { describeSelection, entryDetails, shownEntries, type FileEntry, type FileSort } from "./remote-files";
import { promptText } from "./text-prompt";
import { readUiPref, writeUiPref } from "./workspace-layout";
import { t, tn } from "./i18n.ts";

type LocalFolder = { folder: string; parent: string | null; entries: FileEntry[]; hidden: number };

/** This computer, on the left of the server. */
export function LocalFiles({ sort, showHidden, copies, copyDisabled, onFolder, onCopy, onCopyPath }: {
  sort: FileSort;
  showHidden: boolean;
  /** Changes when a download has finished, so new files show up. */
  copies: number;
  copyDisabled: boolean;
  onFolder: (folder: string) => void;
  onCopy: (paths: string[]) => void;
  onCopyPath: (entries: FileEntry[]) => void;
}) {
  const [listing, setListing] = useState<LocalFolder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>(NO_SELECTION);
  const request = useRef(0);
  /** False when the folder cannot be shown. */
  const go = useCallback(async (path: string | null): Promise<boolean> => {
    const current = ++request.current;
    try {
      const next = await invoke<LocalFolder>("local_list_folder", { path });
      if (current !== request.current) return true;
      setListing(next);
      setError(null);
      writeUiPref("localFolder", next.folder);
      onFolder(next.folder);
      return true;
    } catch (failure) {
      if (current !== request.current) return true;
      setError(String(failure));
      return false;
    }
  }, [onFolder]);
  const folder = listing?.folder ?? null;
  const folderRef = useRef(folder);
  useEffect(() => { folderRef.current = folder; });
  useEffect(() => {
    // The remembered folder may be gone, for example on a drive that was removed.
    void go(folderRef.current ?? (readUiPref("localFolder") || null)).then((shown) => { if (!shown && folderRef.current === null) void go(null); });
  }, [copies, go]);

  const entries = useMemo(() => shownEntries(listing?.entries ?? [], sort, showHidden), [listing, showHidden, sort]);
  const chosen = entries.filter((entry) => selection.paths.has(entry.path));
  const act = async (command: string, args: Record<string, unknown>) => {
    try {
      await invoke(command, args);
      await go(folder);
    } catch (failure) {
      setError(String(failure));
    }
  };
  const createFolder = async () => {
    const name = (await promptText(t("New folder in {folder}", { folder }), "new-folder"))?.trim();
    if (name && folder) await act("local_create_folder", { path: `${folder.replace(/[\\/]$/, "")}${folder.includes("\\") ? "\\" : "/"}${name}` });
  };
  const rename = async (entry: FileEntry) => {
    const name = (await promptText(t("New name for “{name}”", { name: entry.name }), entry.name))?.trim();
    if (name && name !== entry.name) await act("local_rename", { from: entry.path, name });
  };
  const copy = (files: FileEntry[]) => { if (!copyDisabled && files.length > 0) onCopy(files.map((entry) => entry.path)); };
  const menu = (files: FileEntry[]): MenuItem[] => [
    ...(files.length === 1 && files[0].isDirectory ? [{ label: t("Open"), hint: "Enter", onSelect: () => void go(files[0].path) }] : []),
    { label: t("Copy to the server"), hint: "F5", disabled: copyDisabled, onSelect: () => copy(files) },
    ...(files.length === 1 ? [{ label: t("Rename…"), hint: "F2", separated: true, onSelect: () => void rename(files[0]) }] : []),
    { label: tn(files.length, "Copy path", "Copy paths"), onSelect: () => onCopyPath(files) },
  ];
  return <section className="file-panel" aria-label={t("Files on this computer")}>
    <div className="file-panel-heading"><strong>{t("This computer")}</strong><PathField label={t("Folder on this computer")} path={folder ?? ""} onGo={(path) => void go(path)} />
      <button type="button" aria-label={t("Home folder of this computer")} title={t("Home folder")} onClick={() => void go(null)}><House size={14} /></button>
      <button type="button" aria-label={t("New folder on this computer")} title={t("New folder")} disabled={!folder} onClick={() => void createFolder()}><FolderPlus size={14} /></button>
      <button type="button" aria-label={t("Refresh this computer")} title={t("Refresh")} onClick={() => void go(folder)}><RefreshCw size={14} /></button></div>
    <div className="remote-files-meta"><span aria-live="polite">{describeSelection(chosen, entries.length, (listing?.entries.length ?? 0) + (listing?.hidden ?? 0))}</span>
      {chosen.length > 0 && <span className="remote-files-selection" role="toolbar" aria-label={t("Selected files on this computer")}><button type="button" disabled={copyDisabled} title={t("Copy the selection to the server (F5)")} onClick={() => copy(chosen)}><span>{t("Copy to server")}</span><ArrowRight size={13} /></button></span>}</div>
    {error && <div className="remote-files-error" role="alert"><CircleX size={14} /><span>{error}</span></div>}
    <FileList label={t("Files on this computer")} entries={entries} selection={selection} onSelect={setSelection}
      onOpen={(entry) => { if (entry.isDirectory || entry.isSymlink) void go(entry.path); else copy([entry]); }}
      onParent={() => { if (listing?.parent != null) void go(listing.parent); }} parentDisabled={listing?.parent == null}
      onRename={(entry) => void rename(entry)} onCopy={copy} onDragOut={(files) => void invoke("drag_out", { paths: files.map((entry) => entry.path) }).catch((failure) => setError(String(failure)))} menu={menu}
      detail={(entry) => entry.isRegular && entry.size != null ? formatBytes(entry.size) : ""} hint={(entry) => `${entry.name} · ${entryDetails(entry)}`}>
      {listing && entries.length === 0 && <div className="remote-files-empty">{t("Nothing to show in this folder.")}</div>}
    </FileList>
  </section>;
}
