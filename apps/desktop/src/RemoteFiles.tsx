import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ArrowLeft, CircleX, Columns2, Copy, Download, Ellipsis, FolderInput, FolderPlus, FolderUp, Maximize2, Pencil, RefreshCw, Settings2, ShieldAlert, ShieldCheck, Terminal as TerminalIcon, TextCursorInput, Trash2, Upload } from "lucide-react";
import { FileList } from "./FileList";
import { NO_SELECTION, type Selection } from "./file-selection";
import { formatBytes } from "./format";
import { LocalFiles } from "./LocalFiles";
import { MenuButton, type MenuItem } from "./Menu";
import { PathField } from "./PathField";
import type { DownloadPlace } from "./file-copy";
import { describeSelection, entryDetails, shownEntries, type FileEntry, type FileListStatus, type FileSort, type LocalUploadPickerKind, type RemoteTextDocument, type SshTransferEvent, type TransferProtocol } from "./remote-files";
import { remoteParentPath } from "./remote-path";
import { formatShortcut, TWO_PANELS_SHORTCUT, usesMacShortcuts } from "./keyboard-shortcuts";
import { TransferPanel } from "./TransferPanel";
import { clampSftpDockWidth, readUiPref, SFTP_DOCK_DEFAULT, SFTP_DOCK_MAX, SFTP_DOCK_MIN, writeUiPref } from "./workspace-layout";
import { rightToLeft, t, tn } from "./i18n.ts";

export function SftpDock({ panelRef, children }: { panelRef: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const [width, setWidth] = useState(() => clampSftpDockWidth(Number(readUiPref("sftpDockWidth") ?? SFTP_DOCK_DEFAULT)));
  const latestWidth = useRef(width);
  const resize = (width: number) => {
    latestWidth.current = clampSftpDockWidth(width);
    setWidth(latestWidth.current);
  };
  const persistWidth = () => writeUiPref("sftpDockWidth", String(latestWidth.current));
  return <>
    <div className="sftp-dock-divider" role="separator" aria-label={t("Resize file panel")} aria-controls="sftp-dock"
      tabIndex={0} aria-orientation="vertical" aria-valuemin={SFTP_DOCK_MIN} aria-valuemax={SFTP_DOCK_MAX} aria-valuenow={width}
      onPointerDown={(event) => {
        if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
        if (bounds?.width) resize((rightToLeft() ? event.clientX - bounds.left : bounds.right - event.clientX) * 100 / bounds.width);
      }}
      onLostPointerCapture={persistWidth}
      onDoubleClick={() => { resize(SFTP_DOCK_DEFAULT); persistWidth(); }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        resize(width + ((event.key === "ArrowLeft") !== rightToLeft() ? 4 : -4));
        persistWidth();
      }}
    />
    <div id="sftp-dock" className="sftp-dock" style={{ width: `${width}%` }} ref={panelRef}>{children}</div>
  </>;
}

/** Moves between the two sides with F6. */
function switchSides(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "F6") return;
  event.preventDefault();
  const lists = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(".remote-files-list"));
  const other = lists.find((list) => !list.parentElement?.contains(document.activeElement)) ?? lists[0];
  (other?.querySelector<HTMLElement>('[data-path][tabindex="0"]') ?? other?.querySelector<HTMLElement>("button:not(:disabled)"))?.focus();
}

export type FilesViewProps = {
  docked: boolean;
  twoPanels: boolean;
  server: string;
  entries: FileEntry[];
  path: string;
  /** The server has no SFTP, so everything goes through SCP. */
  withoutSftp: boolean;
  /** Set for FTP, which has no terminal and may have no encryption. */
  ftp?: "encrypted" | "plain";
  status: FileListStatus;
  error: string | null;
  localDropActive: boolean;
  transfers: SshTransferEvent[];
  followsTerminal: boolean;
  onFollowTerminal: (follow: boolean) => void;
  onTerminalFolder: () => void;
  onOpenTerminal: (folder: string) => void;
  onTwoPanels: (on: boolean) => void;
  onSwitchView: () => void;
  onNavigate: (path: string) => void;
  onDownload: (entries: FileEntry[], protocol: TransferProtocol, place?: DownloadPlace) => void;
  onUpload: (protocol: TransferProtocol, pickerKind?: LocalUploadPickerKind, paths?: string[]) => void;
  onCreateDirectory: () => void;
  onRename: (entry: FileEntry) => void;
  onDelete: (entries: FileEntry[]) => void;
  onMove: (entries: FileEntry[]) => void;
  onSetPermissions: (entry: FileEntry) => void;
  onCopyPath: (entries: FileEntry[]) => void;
  onEdit: (entry: FileEntry, encoding: RemoteTextDocument["encoding"]) => void;
  /** Files open in the user's own editor. */
  ownEdits: ReactNode;
  ownEditorFirst: boolean;
  onOwnEditor: (entry: FileEntry) => void;
  onDragOut: (entries: FileEntry[]) => void;
  onCancelTransfer: (transferId: string) => void;
  onRetryTransfer: (transfer: SshTransferEvent) => void;
};

export function RemoteFilesView({ docked, twoPanels: twoPanelsWanted, server, entries, path, withoutSftp, ftp, status, error, localDropActive, transfers, followsTerminal, onFollowTerminal, onTerminalFolder, onOpenTerminal, onTwoPanels, onSwitchView, onNavigate, onDownload, onUpload, onCreateDirectory, onRename, onDelete, onMove, onSetPermissions, onCopyPath, onEdit, ownEdits, ownEditorFirst, onOwnEditor, onDragOut, onCancelTransfer, onRetryTransfer }: FilesViewProps) {
  const [transferProtocol, setTransferProtocol] = useState<TransferProtocol>("sftp");
  const [openEncoding, setOpenEncoding] = useState<RemoteTextDocument["encoding"]>("utf-8");
  const [sort, setSort] = useState<FileSort>("name");
  const [showHidden, setShowHidden] = useState(!docked);
  const [selection, setSelection] = useState<Selection>(NO_SELECTION);
  const [localFolder, setLocalFolder] = useState("");
  const twoPanels = twoPanelsWanted && !docked;
  const compact = docked || twoPanels;
  const visibleEntries = useMemo(() => shownEntries(entries, sort, showHidden), [entries, showHidden, sort]);
  const chosen = useMemo(() => visibleEntries.filter((entry) => selection.paths.has(entry.path)), [selection, visibleEntries]);
  const downloads = transfers.filter(({ direction, state }) => direction === "download" && (state === "completed" || state === "failed")).length;
  const mac = usesMacShortcuts();
  const ready = status === "ready";
  // With both sides open a download goes to the folder on the left.
  const place: DownloadPlace | undefined = twoPanels && localFolder ? { folder: localFolder } : undefined;

  const menu = (files: FileEntry[]): MenuItem[] => {
    const single = files.length === 1 ? files[0] : null;
    return [
      ...(single?.isDirectory ? [{ label: t("Open"), hint: "Enter", onSelect: () => onNavigate(single.path) }, ...(ftp ? [] : [{ label: t("Open a terminal here"), onSelect: () => onOpenTerminal(single.path) }])] : []),
      ...(single?.isRegular ? [{ label: t("Edit"), hint: ownEditorFirst ? undefined : "Enter", onSelect: () => onEdit(single, openEncoding) }] : []),
      ...(single && !single.isDirectory ? [{ label: t("Open in your editor"), hint: ownEditorFirst ? "Enter" : undefined, onSelect: () => onOwnEditor(single) }] : []),
      { label: twoPanels ? t("Copy to this computer") : t("Download"), hint: twoPanels ? "F5" : undefined, separated: true, onSelect: () => onDownload(files, transferProtocol, place) },
      { label: t("Download to…"), onSelect: () => onDownload(files, transferProtocol, "ask") },
      ...(single ? [{ label: t("Rename…"), hint: "F2", separated: true, onSelect: () => onRename(single) }] : []),
      { label: t("Move to…"), separated: !single, onSelect: () => onMove(files) },
      { label: tn(files.length, "Copy path", "Copy paths"), onSelect: () => onCopyPath(files) },
      ...(single ? [{ label: t("Permissions…"), disabled: single.isSymlink, onSelect: () => onSetPermissions(single) }] : []),
      { label: t("Delete…"), hint: mac ? "⌘⌫" : "Del", separated: true, onSelect: () => onDelete(files) },
    ];
  };
  const more: MenuItem[] = [
    ...(ftp ? [] : [{ label: t("Go to the folder of the terminal"), disabled: status === "idle", onSelect: onTerminalFolder },
    { label: t("Follow the folder of the terminal"), checked: followsTerminal, onSelect: () => onFollowTerminal(!followsTerminal) },
    { label: t("Open a terminal here"), disabled: !ready, onSelect: () => onOpenTerminal(path) }]),
    ...(docked ? [{ label: t("Show hidden files"), checked: showHidden, separated: true, onSelect: () => setShowHidden(!showHidden) }] : []),
    { label: t("This computer and the server side by side"), hint: formatShortcut(TWO_PANELS_SHORTCUT), checked: twoPanels, separated: !docked, onSelect: () => onTwoPanels(!twoPanels) },
  ];

  const list = <section className="file-panel" aria-label={t("Files on {server}", { server })}>
    <div className="file-panel-heading">{twoPanels && <strong title={server}>{server}</strong>}<PathField label={t("Folder on the server")} path={path === "." ? "" : path} onGo={(folder) => onNavigate(folder === "~" ? "." : folder.startsWith("~/") ? `./${folder.slice(2)}` : folder)} /></div>
    <div className="remote-files-meta"><span aria-live="polite">{ready ? describeSelection(chosen, visibleEntries.length, entries.length) : status === "error" ? t("Unable to list directory") : status === "idle" ? t("Waiting for the connection") : t("Loading files")}</span>
      {chosen.length > 0 ? <span className="remote-files-selection" role="toolbar" aria-label={t("Selected files")}>
        <button type="button" onClick={() => onDownload(chosen, transferProtocol, place)} title={twoPanels ? t("Copy the selection to this computer (F5)") : t("Download the selection")} aria-label={t("Download the selection")}>{twoPanels ? <ArrowLeft size={13} /> : <Download size={13} />}<span>{twoPanels ? t("Copy here") : t("Download")}</span></button>
        {!compact && <button type="button" onClick={() => onDownload(chosen, transferProtocol, "ask")} title={t("Choose a folder and download the selection")}>{t("Download to…")}</button>}
        <button type="button" onClick={() => onMove(chosen)} title={t("Move the selection")} aria-label={t("Move the selection")}><FolderInput size={13} /><span>{t("Move")}</span></button>
        <button type="button" onClick={() => onCopyPath(chosen)} title={t("Copy the paths of the selection")} aria-label={t("Copy the paths of the selection")}><Copy size={13} /><span>{t("Copy path")}</span></button>
        <button type="button" className="danger" onClick={() => onDelete(chosen)} title={t("Delete the selection")} aria-label={t("Delete the selection")}><Trash2 size={13} /><span>{t("Delete")}</span></button>
      </span> : ftp === "plain" ? <span className="remote-files-unsafe"><ShieldAlert size={13} /> {t("Not encrypted")}</span> : !docked && <span className="remote-files-safe"><ShieldCheck size={13} /> {ftp ? t("Encrypted by TLS") : withoutSftp ? t("No SFTP on this server, using SCP") : t("Encrypted by SSH")}</span>}</div>
    {localDropActive && <div className="remote-files-drop-zone" role="status"><Upload size={16} /><strong>{t("Drop files or folders to upload them here")}</strong><span>{t("You are asked first when a name is already in use.")}</span></div>}
    {error && <div className="remote-files-error" role="alert"><CircleX size={14} /><span>{error}</span></div>}
    <FileList label={t("Remote files")} entries={visibleEntries} selection={selection} onSelect={setSelection}
      onOpen={(entry) => { if (entry.isDirectory || entry.isSymlink) onNavigate(entry.path); else if (ownEditorFirst) onOwnEditor(entry); else if (entry.isRegular) onEdit(entry, openEncoding); }}
      onParent={() => { if (ready) onNavigate(remoteParentPath(path)); }} parentDisabled={!ready}
      onDelete={onDelete} onRename={onRename} onDragOut={onDragOut} onCopy={twoPanels ? (files) => onDownload(files, transferProtocol, place) : undefined} menu={menu}
      detail={(entry) => compact ? (entry.isRegular && entry.size != null ? formatBytes(entry.size) : "") : entryDetails(entry)}
      hint={(entry) => `${entry.name} · ${entryDetails(entry)}`}
      actions={twoPanels ? undefined : (entry) => <div role="gridcell" className="remote-file-actions">
        <button className="remote-file-action" onClick={() => onDownload([entry], transferProtocol)} title={`${entry.isDirectory ? t("Download directory") : t("Download")} ${entry.name}`} aria-label={`${entry.isDirectory ? t("Download directory") : t("Download")} ${entry.name}`}><Download size={14} /></button>
        {entry.isRegular && <button className="remote-file-action" onClick={() => onEdit(entry, openEncoding)} title={t("Edit {name} as {openEncoding}", { name: entry.name, openEncoding })} aria-label={t("Edit {name}", { name: entry.name })}><Pencil size={14} /></button>}
        {!docked && <>
        <button className="remote-file-action" onClick={() => onCopyPath([entry])} title={t("Copy path for {name}", { name: entry.name })} aria-label={t("Copy path for {name}", { name: entry.name })}><Copy size={14} /></button>
        <button className="remote-file-action" onClick={() => onSetPermissions(entry)} title={t("Change permissions for {name}", { name: entry.name })} aria-label={t("Change permissions for {name}", { name: entry.name })}><Settings2 size={14} /></button>
        <button className="remote-file-action" onClick={() => onRename(entry)} title={t("Rename {name}", { name: entry.name })} aria-label={t("Rename {name}", { name: entry.name })}><TextCursorInput size={14} /></button>
        <button className="remote-file-action danger" onClick={() => onDelete([entry])} title={t("Delete {name}", { name: entry.name })} aria-label={t("Delete {name}", { name: entry.name })}><Trash2 size={14} /></button>
        </>}
      </div>}>
      {ready && entries.length === 0 && <div className="remote-files-empty">{t("This directory is empty.")}</div>}
    </FileList>
  </section>;

  return <section className={`remote-files${docked ? " remote-files-docked" : ""}${twoPanels ? " remote-files-two" : ""}`} aria-label={twoPanels ? t("File manager") : t("Remote files")}>
    <div className="remote-files-toolbar">
      <div className="remote-files-toolbar-actions">
        {!ftp && <button className="outline-button" aria-label={docked ? t("Expand files") : t("Open terminal")} title={docked ? t("Expand files") : t("Open terminal")} onClick={onSwitchView}>{docked ? <Maximize2 size={14} /> : <TerminalIcon size={14} />}<span>{docked ? t("Expand files") : t("Open terminal")}</span></button>}
        {!docked && <button className="outline-button" aria-label={t("Two panels")} aria-pressed={twoPanels} title={t("This computer and the server side by side ({keys})", { keys: formatShortcut(TWO_PANELS_SHORTCUT) })} onClick={() => onTwoPanels(!twoPanels)}><Columns2 size={14} /><span>{t("Two panels")}</span></button>}
        <button className="outline-button" aria-label={t("New folder")} title={t("New folder")} onClick={onCreateDirectory} disabled={!ready}><FolderPlus size={14} /><span>{t("New folder")}</span></button>
        <button className="outline-button" aria-label={t("Upload files")} title={t("Upload files")} onClick={() => onUpload(transferProtocol, "files")} disabled={!ready}><Upload size={14} /><span>{t("Upload files")}</span></button>
        <button className="outline-button" aria-label={t("Upload folder")} title={t("Upload folder")} onClick={() => onUpload(transferProtocol, "directory")} disabled={!ready}><FolderUp size={14} /><span>{t("Upload folder")}</span></button>
        <button className="outline-button" aria-label={t("Refresh directory")} title={t("Refresh directory")} onClick={() => onNavigate(path)} disabled={status === "loading" || status === "idle"}><RefreshCw size={14} /><span>{status === "loading" ? t("Refreshing") : t("Refresh")}</span></button>
        <MenuButton label={t("More for files")} items={more} className="outline-button"><Ellipsis size={14} /></MenuButton>
      </div>
      {!docked && <div className="remote-files-toolbar-actions">
        {!ftp && <label className="transfer-protocol-select">{t("Transport")}<select aria-label={t("Transfer transport")} value={transferProtocol} onChange={(event) => setTransferProtocol(event.target.value as TransferProtocol)}><option value="sftp">{t("SFTP · recommended")}</option><option value="scp">{t("SCP · older devices")}</option></select></label>}
        <label className="transfer-protocol-select">{t("Sort")}<select aria-label={t("Sort remote files")} value={sort} onChange={(event) => setSort(event.target.value as FileSort)}><option value="name">{t("Name")}</option><option value="type">{t("Type")}</option><option value="size">{t("Size")}</option><option value="modified">{t("Modified")}</option></select></label>
        <label className="transfer-protocol-select">{t("Open text as")}<select aria-label={t("Encoding for opening remote text files")} value={openEncoding} onChange={(event) => setOpenEncoding(event.target.value as RemoteTextDocument["encoding"])}><option value="utf-8">UTF-8</option><option value="windows-1252">{"Windows-1252"}</option></select></label>
        <label className="remote-files-hidden"><input type="checkbox" checked={showHidden} onChange={(event) => setShowHidden(event.target.checked)} /> {t("Hidden")}</label>
      </div>}
    </div>
    <div className="file-panels" onKeyDown={twoPanels ? switchSides : undefined}>
      {twoPanels && <LocalFiles sort={sort} showHidden={showHidden} copies={downloads} copyDisabled={!ready} onFolder={setLocalFolder} onCopy={(paths) => onUpload(transferProtocol, "files", paths)} onCopyPath={onCopyPath} />}
      {list}
    </div>
    {ownEdits}
    {transfers.length > 0 && <TransferPanel transfers={transfers} onCancelTransfer={onCancelTransfer} onRetryTransfer={onRetryTransfer} />}
    {!docked && <div className="remote-files-note">{t("Files are copied under a temporary name, {what} and only then put in place, so a cancelled copy never looks complete.", { what: ftp ? t("checked by size (FTP has no checksums)") : t("compared with the original") })}</div>}
  </section>;
}
