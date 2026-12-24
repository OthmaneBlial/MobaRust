import type { SavedSession } from "./saved-session";
import { layoutTerminalIds, type SplitAxis, type TerminalLayoutNode } from "./terminal-layout.ts";
import type { TabLayouts } from "./tab-layouts.ts";
import { parseRestoredTabs } from "./workspace-layout.ts";
import { createWorkspaceTerminal, LOCAL_SHELLS, type LocalShell, type LocalTerminalTarget, type WorkspaceTerminal } from "./workspace-terminal.ts";
import { t } from "./i18n.ts";

/** A named set of tabs. It names saved sessions and local shells, nothing more. */
export type Workspace = { id: string; name: string; cold?: boolean; tabs: WorkspaceTab[]; splits?: WorkspaceLayout[]; active?: number };
export type WorkspaceTab = { label: string; renamed?: boolean; pinned?: boolean; color?: string; session?: string; shell?: string; folder?: string };
/** A number is the place of a tab in `tabs`. */
export type WorkspaceLayout = number | { direction: SplitAxis; ratio: number; first: WorkspaceLayout; second: WorkspaceLayout };

const WSL = "wsl:";

/** What a local shell needs to open again. A shell with a startup command belongs to a saved session. */
function shellOf(target: LocalTerminalTarget): string | undefined | null {
  if (target.startupCommand || target.environment?.length) return null;
  return target.type === "wsl" ? WSL + target.distribution : target.shell;
}

/** The open tabs as a workspace. Connections that are not saved cannot open again and are left out. */
export function captureWorkspace(name: string, cold: boolean, tabs: WorkspaceTerminal[], { shown, parked }: TabLayouts, activeId: string, sessions: ReadonlySet<string>, folderOf: (id: string) => string | undefined): { workspace: Workspace; leftOut: string[] } {
  const places = new Map<string, number>();
  const saved: WorkspaceTab[] = [];
  const leftOut: string[] = [];
  for (const tab of tabs) {
    const session = tab.savedId ?? tab.profileId;
    const shell = tab.remoteProtocol ? null : shellOf(tab.localTarget);
    const known = session !== undefined && sessions.has(session);
    if (!known && shell === null) {
      leftOut.push(tab.label);
      continue;
    }
    places.set(tab.id, saved.length);
    saved.push({
      label: tab.label.trim() || t("local shell"),
      renamed: tab.pinnedLabel || undefined,
      pinned: tab.pinned || undefined,
      color: tab.color,
      ...(known ? { session } : { shell: shell ?? undefined, folder: folderOf(tab.id) ?? tab.localTarget.cwd }),
    });
  }
  const layoutOf = (node: TerminalLayoutNode): WorkspaceLayout | null => {
    if (node.kind === "pane") return places.get(node.terminalId) ?? null;
    const [first, second] = [layoutOf(node.first), layoutOf(node.second)];
    if (first === null || second === null) return first ?? second;
    return { direction: node.direction, ratio: Math.max(1, Math.min(99, Math.round(node.ratio))), first, second };
  };
  const splits = [shown, ...parked].map(layoutOf).filter((layout): layout is WorkspaceLayout => layout !== null && typeof layout !== "number");
  return { workspace: { id: crypto.randomUUID(), name, cold: cold || undefined, tabs: saved, splits, active: places.get(activeId) ?? 0 }, leftOut };
}

const PROTOCOLS: Record<string, WorkspaceTerminal["remoteProtocol"]> = { SSH: "ssh", FTP: "ftp", TELNET: "telnet", SERIAL: "serial", RDP: "rdp", VNC: "vnc", WEB: "web" };

/** A tab that waits until the user connects it. */
export function coldTab(session: SavedSession, extra: Partial<WorkspaceTerminal> = {}): WorkspaceTerminal {
  if (session.protocol === "LOCAL") return { ...createWorkspaceTerminal({ label: session.name, savedId: session.id }), cold: true, status: "closed", ...extra };
  const id = session.protocol === "SSH" || session.protocol === "FTP" || session.protocol === "WEB" ? { savedId: session.id } : { profileId: session.id };
  return { ...createWorkspaceTerminal({ label: session.name, remoteProtocol: PROTOCOLS[session.protocol], remoteHost: session.hostname, ...id }), cold: true, status: "closed", ...extra };
}

/** The tabs of a workspace, all waiting, and where they are. Sessions that were deleted are named. */
export function openWorkspace(workspace: Workspace, sessions: SavedSession[]): { tabs: WorkspaceTerminal[]; splits: TerminalLayoutNode[]; active: string | undefined; missing: string[] } {
  const missing: string[] = [];
  const opened = workspace.tabs.map((tab): WorkspaceTerminal | null => {
    const extra = { label: tab.label, pinnedLabel: tab.renamed, pinned: tab.pinned, color: tab.color };
    if (tab.session) {
      const session = sessions.find(({ id }) => id === tab.session);
      // A name that came from the shell says little before it runs again.
      if (session) return coldTab(session, { ...extra, label: tab.renamed ? tab.label : session.name });
      missing.push(tab.label);
      return null;
    }
    const cwd = tab.folder;
    const shell = LOCAL_SHELLS.includes(tab.shell as LocalShell) ? tab.shell as LocalShell : undefined;
    const localTarget: LocalTerminalTarget = tab.shell?.startsWith(WSL) ? { type: "wsl", distribution: tab.shell.slice(WSL.length), cwd } : { type: "default", shell, cwd };
    return { ...createWorkspaceTerminal({ ...extra, localTarget }), cold: true, status: "closed" };
  });
  const nodeOf = (layout: WorkspaceLayout): TerminalLayoutNode | null => {
    if (typeof layout === "number") {
      const tab = opened[layout];
      return tab ? { kind: "pane", terminalId: tab.id } : null;
    }
    const [first, second] = [nodeOf(layout.first), nodeOf(layout.second)];
    if (!first || !second) return first ?? second;
    return { kind: "split", direction: layout.direction, ratio: layout.ratio, first, second };
  };
  const tabs = opened.filter((tab): tab is WorkspaceTerminal => tab !== null);
  const splits = (workspace.splits ?? []).map(nodeOf).filter((node): node is TerminalLayoutNode => node?.kind === "split" && layoutTerminalIds(node).length > 1);
  return { tabs, splits, active: (opened[workspace.active ?? 0] ?? tabs[0])?.id, missing };
}

/** The tabs of the last run. Before there were workspaces they were kept as a simple list. */
export function parseLastTabs(raw: string | null, list: string | null): Workspace | null {
  const fromList = (): Workspace => ({ id: "", name: t("Last tabs"), tabs: parseRestoredTabs(list).map((tab) => "savedId" in tab ? { label: tab.label, session: tab.savedId } : { label: tab.label, shell: tab.shell, folder: tab.cwd }) });
  if (raw === null) return fromList();
  try {
    const value = JSON.parse(raw) as Workspace;
    return Array.isArray(value?.tabs) ? value : null;
  } catch {
    return null;
  }
}
