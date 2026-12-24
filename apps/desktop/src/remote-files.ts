import { formatBytes } from "./format.ts";
import { t, tn } from "./i18n.ts";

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
  if (seconds == null || !Number.isFinite(seconds)) return t("modified unknown");
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? t("modified unknown") : t("modified {date}", { date: date.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }) });
}

function formatPermissions(permissions?: number | null) {
  if (permissions == null || !Number.isFinite(permissions)) return null;
  return t("mode {mode}", { mode: ((permissions >>> 0) & 0o7777).toString(8).padStart(4, "0") });
}

function formatOwner(entry: FileEntry) {
  const owner = entry.owner?.trim() || (entry.uid != null ? `uid ${entry.uid}` : null);
  const group = entry.group?.trim() || (entry.gid != null ? `gid ${entry.gid}` : null);
  return owner && group ? `${owner}:${group}` : owner || group;
}

export function entryDetails(entry: FileEntry) {
  return [
    entry.isDirectory ? t("directory") : entry.isSymlink ? t("symlink") : entry.isRegular ? (entry.size == null ? t("size unknown") : formatBytes(entry.size)) : t("special file"),
    formatModified(entry.modifiedUnixSeconds),
    formatPermissions(entry.permissions),
    formatOwner(entry),
  ].filter(Boolean).join(" · ");
}

/** "2 files and 1 folder" */
export function describeEntries(entries: FileEntry[]): string {
  const folders = entries.filter((entry) => entry.isDirectory).length;
  const links = entries.filter((entry) => entry.isSymlink).length;
  const files = entries.length - folders - links;
  const parts = [files && tn(files, "{n} file", "{n} files"), folders && tn(folders, "{n} folder", "{n} folders"), links && tn(links, "{n} link", "{n} links")].filter(Boolean);
  return parts.length < 2 ? parts.join("") : t("{parts} and {value}", { parts: parts.slice(0, -1).join(", "), value: parts.at(-1) });
}

/** "3 of 20 selected · 4 KB", or how many there are. */
export function describeSelection(chosen: FileEntry[], shown: number, all: number): string {
  if (chosen.length === 0) return shown === all ? tn(all, "{n} entry", "{n} entries") : t("{shown} of {all}", { shown: shown.toLocaleString(), all: tn(all, "{n} entry", "{n} entries") });
  const size = chosen.reduce((sum, entry) => sum + (entry.isRegular ? entry.size ?? 0 : 0), 0);
  return t("{count} of {shown} selected{what}", { count: chosen.length.toLocaleString(), shown: shown.toLocaleString(), what: size > 0 ? ` · ${formatBytes(size)}` : "" });
}

/** What is known about a finished copy, in plain words. A size check is never called more than that. */
export function describeOutcome(outcome: CopyOutcome | undefined): string {
  if (!outcome) return "";
  const parts: string[] = [];
  if (outcome.files > 0) {
    if (outcome.files > 1) parts.push(tn(outcome.files, "{n} file", "{n} files"));
    parts.push(outcome.verified === outcome.files ? t("checked with SHA-256") : outcome.verified > 0 ? t("{verified} checked with SHA-256, the others by size only", { verified: outcome.verified.toLocaleString() }) : t("size checked only"));
  }
  if (outcome.skipped > 0) parts.push(t("{skipped} skipped", { skipped: outcome.skipped.toLocaleString() }));
  if (outcome.plain > 0) parts.push(outcome.files === 1 ? t("date or permissions not kept") : t("date or permissions not kept for {n}", { n: outcome.plain.toLocaleString() }));
  if (outcome.protocol === "scp") parts.push(t("the server refused SFTP, so SCP was used"));
  if (outcome.protocol === "sftp") parts.push(t("SCP was not possible, so SFTP was used"));
  return parts.join(" · ");
}
