// Pure workspace helpers: UI preferences, closed-tab history, session-group
// trees, bounded group opening and `--open-group` name resolution.

import { LOCAL_SHELLS, type LocalShell } from "./workspace-terminal.ts";

const PREFIX = "mobarust.ui.";

// Approving a startup command trusts it on this computer only.
const THIS_COMPUTER_ONLY = "startupApprovals";
let portable: { prefs: Record<string, string>; save: (key: string, value: string) => void } | null = null;

/** Keeps preferences in the portable data folder instead of the web view's storage. */
export function keepPrefsInDataFolder(prefs: Record<string, string>, save: (key: string, value: string) => void): void {
  portable = { prefs: { ...prefs }, save };
}

export function readUiPref(key: string): string | null {
  if (portable && key !== THIS_COMPUTER_ONLY) return Object.hasOwn(portable.prefs, key) ? portable.prefs[key] : null;
  try {
    return globalThis.localStorage?.getItem(PREFIX + key) ?? null;
  } catch {
    return null;
  }
}

export function writeUiPref(key: string, value: string): void {
  if (portable && key !== THIS_COMPUTER_ONLY) {
    if (readUiPref(key) === value) return;
    portable.prefs[key] = value;
    portable.save(key, value);
    return;
  }
  try {
    globalThis.localStorage?.setItem(PREFIX + key, value);
  } catch {
    // Preferences are conveniences; private or blocked storage is fine.
  }
}

function startupApprovals(): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(readUiPref("startupApprovals") ?? "{}");
    return value && typeof value === "object" ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** True only for the exact command the user approved on this device, so an
 * import or edit that changes it is asked about again. */
export function startupPreapproved(sessionId: string | undefined, command: string | null | undefined): boolean {
  const trimmed = command?.trim();
  return Boolean(sessionId && trimmed && startupApprovals()[sessionId] === trimmed);
}

/** A session's proxy command is approved apart from its startup command. */
export const proxyApproval = (sessionId: string) => `${sessionId}:proxy`;
export const signInApproval = (sessionId: string) => `${sessionId}:sign-in`;

export function preapproveStartup(sessionId: string, command: string | null | undefined): void {
  // JSON leaves out an undefined entry, which forgets the approval.
  writeUiPref("startupApprovals", JSON.stringify({ ...startupApprovals(), [sessionId]: command?.trim() || undefined }));
}

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 480;
export function clampSidebarWidth(width: number): number {
  return Number.isFinite(width) ? Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(width))) : 260;
}

export const SFTP_DOCK_MIN = 24;
export const SFTP_DOCK_MAX = 48;
export const SFTP_DOCK_DEFAULT = 34;
export function clampSftpDockWidth(percent: number): number {
  return Number.isFinite(percent)
    ? Math.min(SFTP_DOCK_MAX, Math.max(SFTP_DOCK_MIN, Math.round(percent)))
    : SFTP_DOCK_DEFAULT;
}

export function broadcastTargetLabels(tabs: readonly { id: string; label: string }[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const { label } of tabs) counts.set(label, (counts.get(label) ?? 0) + 1);
  return new Map(tabs.map(({ id, label }, index) => [
    id,
    counts.get(label) === 1 ? label : `${label} · tab ${index + 1}`,
  ]));
}

export const MAX_CLOSED_TABS = 10;
export function pushClosed<T>(stack: T[], item: T): T[] {
  return [...stack, item].slice(-MAX_CLOSED_TABS);
}

export type FolderNode = { path: string; name: string; depth: number; total: number };

/** Every folder path (including ancestors of "A/B/C") with its subtree size.
 * `created` lists folders to show even while they hold no session. */
export function folderTree(folders: string[], created: string[] = []): FolderNode[] {
  const totals = new Map<string, number>();
  const count = (folder: string, sessions: number) => {
    const parts = folder.split("/").map((part) => part.trim()).filter(Boolean);
    for (let index = 1; index <= parts.length; index += 1) {
      const path = parts.slice(0, index).join("/");
      totals.set(path, (totals.get(path) ?? 0) + sessions);
    }
  };
  for (const folder of folders) count(folder, 1);
  for (const folder of created) count(folder, 0);
  return [...totals.entries()]
    .sort(([first], [second]) => first.localeCompare(second, undefined, { sensitivity: "base" }))
    .map(([path, total]) => {
      const parts = path.split("/");
      return { path, name: parts[parts.length - 1], depth: parts.length - 1, total };
    });
}

export function normalizeFolder(folder: string | null | undefined, fallback: string): string {
  const normalized = (folder ?? "").split("/").map((part) => part.trim()).filter(Boolean).join("/");
  return normalized || fallback;
}

export function inFolder(folder: string, path: string): boolean {
  return folder === path || folder.startsWith(`${path}/`);
}

/** The path a folder or anything below it gets when `from` becomes `to`. */
export function movedFolder(folder: string, from: string, to: string): string {
  return inFolder(folder, from) ? normalizeFolder(`${to}${folder.slice(from.length)}`, "") : folder;
}

/** Sessions the user placed by hand come first, in that order; the rest follow by name. */
export function orderSessions<T extends { id?: string; name: string }>(rows: T[], order: string[]): T[] {
  const places = new Map(order.map((id, index) => [id, index]));
  const place = (row: T) => places.get(row.id ?? "") ?? Number.MAX_SAFE_INTEGER;
  return [...rows].sort((first, second) => place(first) - place(second)
    || first.name.localeCompare(second.name, undefined, { numeric: true, sensitivity: "base" }));
}

/** A new order that puts `id` before or after `target` among its visible siblings. */
export function placeSession(order: string[], siblings: string[], id: string, target: string, after: boolean): string[] {
  const placed = siblings.filter((sibling) => sibling !== id);
  const index = placed.indexOf(target);
  if (index < 0) return order;
  placed.splice(index + (after ? 1 : 0), 0, id);
  return [...order.filter((entry) => !placed.includes(entry)), ...placed];
}

export function sshSessionIdsByFolder(rows: { id?: string; type: string; folder?: string | null }[]): Map<string, string[]> {
  const idsByFolder = new Map<string, string[]>();
  for (const { id, type, folder } of rows) {
    if (!id || type !== "SSH") continue;
    const parts = normalizeFolder(folder, "Unfiled").split("/");
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const path = parts.slice(0, depth).join("/");
      const ids = idsByFolder.get(path);
      if (ids) ids.push(id);
      else idsByFolder.set(path, [id]);
    }
  }
  return idsByFolder;
}

export type GroupResolution = { kind: "match"; path: string } | { kind: "ambiguous"; paths: string[] } | { kind: "none" };

/** Exact path, then case-insensitive path, then unique last-segment name. */
export function resolveGroupName(name: string, paths: string[]): GroupResolution {
  const wanted = name.trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!wanted) return { kind: "none" };
  if (paths.includes(wanted)) return { kind: "match", path: wanted };
  const lower = wanted.toLowerCase();
  for (const candidates of [
    paths.filter((path) => path.toLowerCase() === lower),
    paths.filter((path) => path.split("/").pop()?.toLowerCase() === lower),
  ]) {
    if (candidates.length === 1) return { kind: "match", path: candidates[0] };
    if (candidates.length > 1) return { kind: "ambiguous", paths: candidates };
  }
  return { kind: "none" };
}

/**
 * Runs `task` for each item with at most `limit` in flight. Stops starting new
 * items once `cancelled()` is true; items never started are reported "cancelled".
 */
export async function runBounded<T>(
  items: T[],
  limit: number,
  task: (item: T, index: number) => Promise<void>,
  cancelled: () => boolean,
  onSkip: (item: T, index: number) => void,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      if (cancelled()) {
        onSkip(items[index], index);
        continue;
      }
      await task(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
}

const GROUP_HUES = 6;

export const sessionAccentOptions = {
  default: { label: "Default", hue: undefined },
  red: { label: "Red", hue: "var(--coral)" },
  amber: { label: "Amber", hue: "var(--warn)" },
  green: { label: "Green", hue: "var(--mint)" },
  blue: { label: "Blue", hue: "var(--g1)" },
  violet: { label: "Violet", hue: "var(--g2)" },
};

export type SessionAccent = keyof typeof sessionAccentOptions;

export function parseSessionAccents(raw: string | null): Map<string, SessionAccent> {
  let value: unknown;
  try { value = JSON.parse(raw ?? "[]"); } catch { return new Map(); }
  const accents = new Map<string, SessionAccent>();
  if (!Array.isArray(value)) return accents;
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [id, accent] = pair;
    if (shortText(id, 128) && typeof accent === "string" && accent !== "default" && Object.hasOwn(sessionAccentOptions, accent)) {
      accents.set(id, accent as SessionAccent);
    }
  }
  return accents;
}

/** Stable hue token for a session group, keyed by its top-level folder. */
export function groupHue(folder: string | null | undefined): string | undefined {
  const top = (folder ?? "").split("/")[0].trim();
  if (!top) return undefined;
  let hash = 0;
  for (const char of top) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
  return `var(--g${(hash % GROUP_HUES) + 1})`;
}

const MAX_PINNED_GROUPS = 50;
const MAX_RESTORED_TABS = 20;
const shortText = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max && ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127);

/** Pinned group paths from local storage; anything malformed is dropped. */
export function parsePinnedGroups(raw: string | null, limit = MAX_PINNED_GROUPS): string[] {
  let value: unknown;
  try { value = JSON.parse(raw ?? "[]"); } catch { return []; }
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is string => shortText(item, 512)))].slice(0, limit);
}

export type RestoredTab = { savedId: string; label: string } | { shell?: LocalShell; cwd?: string; label: string };

/** Tabs to reopen from local storage. Only saved-session ids and plain shells from a fixed list are accepted. */
export function parseRestoredTabs(raw: string | null): RestoredTab[] {
  let value: unknown;
  try { value = JSON.parse(raw ?? "[]"); } catch { return []; }
  if (!Array.isArray(value)) return [];
  const tabs: RestoredTab[] = [];
  for (const item of value.slice(0, MAX_RESTORED_TABS)) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    if (!shortText(entry.label, 200)) continue;
    if ("savedId" in entry) {
      if (shortText(entry.savedId, 128)) tabs.push({ savedId: entry.savedId, label: entry.label });
      continue;
    }
    if (entry.shell !== undefined && !LOCAL_SHELLS.includes(entry.shell as LocalShell)) continue;
    if (entry.cwd !== undefined && !shortText(entry.cwd, 4096)) continue;
    tabs.push({ shell: entry.shell as LocalShell | undefined, cwd: entry.cwd as string | undefined, label: entry.label });
  }
  return tabs;
}
