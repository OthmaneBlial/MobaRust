import { formatBytes } from "./format.ts";

export type FileEntry = {
  name: string;
  path: string;
  size: number | null;
  isDirectory: boolean;
  isRegular: boolean;
  isSymlink: boolean;
  modifiedUnixSeconds?: number | null;
  uid?: number | null;
  owner?: string | null;
  gid?: number | null;
  group?: string | null;
  permissions?: number | null;
};

export type RemoteTextDocument = {
  path: string;
  content: string;
  revision: string;
  size: number;
  modifiedUnixSeconds?: number | null;
  permissions?: number | null;
  encoding: "utf-8" | "windows-1252";
  backupCleanupFailed?: boolean;
};

export type TransferProtocol = "sftp" | "scp" | "ftp";
export type LocalUploadPickerKind = "files" | "directory";
export type FileSort = "name" | "type" | "size" | "modified";
export type FileListStatus = "idle" | "loading" | "ready" | "error";

export type TransferState = "queued" | "preparing" | "running" | "paused" | "cancelling" | "cancelled" | "completed" | "failed";

export type CopyOutcome = { files: number; skipped: number; verified: number; plain: number; protocol?: TransferProtocol };

export type SshTransferEvent = {
  transferId: string;
  terminalId: string;
  direction: "download" | "upload";
  protocol: TransferProtocol;
  source: string;
  destination: string;
  recursive: boolean;
  /** Files and folders chosen for this one copy. */
  items: number;
  outcome?: CopyOutcome;
  bytesTransferred: number;
  totalBytes?: number | null;
  bytesPerSecond?: number | null;
  etaSeconds?: number | null;
  state: TransferState;
  error?: string | null;
};

/** The names of a list in the chosen order. Hidden files start with a dot. */
export function shownEntries(entries: FileEntry[], sort: FileSort, showHidden: boolean): FileEntry[] {
  return entries
    .filter((entry) => showHidden || !entry.name.startsWith("."))
    .sort((first, second) => {
      if (sort === "type" && first.isDirectory !== second.isDirectory) return first.isDirectory ? -1 : 1;
      if (sort === "size" && first.size !== second.size) {
        if (first.size == null) return 1;
        if (second.size == null) return -1;
        return second.size > first.size ? 1 : -1;
      }
      if (sort === "modified" && first.modifiedUnixSeconds !== second.modifiedUnixSeconds) return (second.modifiedUnixSeconds ?? 0) > (first.modifiedUnixSeconds ?? 0) ? 1 : -1;
      return first.name.localeCompare(second.name, undefined, { sensitivity: "base", numeric: true });
    });
}

function formatModified(seconds?: number | null) {
  if (seconds == null || !Number.isFinite(seconds)) return "modified unknown";
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? "modified unknown" : `modified ${date.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" })}`;
}

function formatPermissions(permissions?: number | null) {
  if (permissions == null || !Number.isFinite(permissions)) return null;
  return `mode ${((permissions >>> 0) & 0o7777).toString(8).padStart(4, "0")}`;
}

function formatOwner(entry: FileEntry) {
  const owner = entry.owner?.trim() || (entry.uid != null ? `uid ${entry.uid}` : null);
  const group = entry.group?.trim() || (entry.gid != null ? `gid ${entry.gid}` : null);
  return owner && group ? `${owner}:${group}` : owner || group;
}

export function entryDetails(entry: FileEntry) {
  return [
    entry.isDirectory ? "directory" : entry.isSymlink ? "symlink" : entry.isRegular ? (entry.size == null ? "size unknown" : formatBytes(entry.size)) : "special file",
    formatModified(entry.modifiedUnixSeconds),
    formatPermissions(entry.permissions),
    formatOwner(entry),
  ].filter(Boolean).join(" · ");
}

const counted = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** "2 files and 1 folder" */
export function describeEntries(entries: FileEntry[]): string {
  const folders = entries.filter((entry) => entry.isDirectory).length;
  const links = entries.filter((entry) => entry.isSymlink).length;
  const files = entries.length - folders - links;
  const parts = [files && counted(files, "file"), folders && counted(folders, "folder"), links && counted(links, "link")].filter(Boolean);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** "3 of 20 selected · 4 KB", or how many there are. */
export function describeSelection(chosen: FileEntry[], shown: number, all: number): string {
  if (chosen.length === 0) return shown === all ? counted(all, "entry", "entries") : `${shown.toLocaleString()} of ${counted(all, "entry", "entries")}`;
  const size = chosen.reduce((sum, entry) => sum + (entry.isRegular ? entry.size ?? 0 : 0), 0);
  return `${chosen.length.toLocaleString()} of ${shown.toLocaleString()} selected${size > 0 ? ` · ${formatBytes(size)}` : ""}`;
}

/** What is known about a finished copy, in plain words. A size check is never called more than that. */
export function describeOutcome(outcome: CopyOutcome | undefined): string {
  if (!outcome) return "";
  const parts: string[] = [];
  if (outcome.files > 0) {
    if (outcome.files > 1) parts.push(counted(outcome.files, "file"));
    parts.push(outcome.verified === outcome.files ? "checked with SHA-256" : outcome.verified > 0 ? `${outcome.verified.toLocaleString()} checked with SHA-256, the others by size only` : "size checked only");
  }
  if (outcome.skipped > 0) parts.push(`${outcome.skipped.toLocaleString()} skipped`);
  if (outcome.plain > 0) parts.push(outcome.files === 1 ? "date or permissions not kept" : `date or permissions not kept for ${outcome.plain.toLocaleString()}`);
  if (outcome.protocol === "scp") parts.push("the server refused SFTP, so SCP was used");
  if (outcome.protocol === "sftp") parts.push("SCP was not possible, so SFTP was used");
  return parts.join(" · ");
}
