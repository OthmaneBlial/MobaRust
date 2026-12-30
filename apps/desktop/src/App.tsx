import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { DesktopPane } from "./DesktopPane";
import { type DesktopOptions, desktopFormFrom, desktopRequest, withDesktop } from "./desktop-session";
import { parseRemoteDesktopProfile } from "./remote-desktop-profile";
import { listen, type Event as TauriEvent, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview, type DragDropEvent } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Terminal, type ITheme } from "@xterm/xterm";
import { ftpRequestFrom, openFtp, withCertificate } from "./ftp-session";
import { FtpPane } from "./FtpSession";
import { WebPane } from "./WebPane";
import { type WebOptions, hostOf, webAddress } from "./web-session";
import { parseQuickConnectUri, type QuickConnectUri } from "./connection-uri";
import { remoteEditorSaveNotice, reloadRemoteEditorDocument } from "./remote-editor";
import { reviewPaste } from "./paste-review";
import { shouldConfirmTerminalPaste } from "./terminal-paste";
import { approveTerminalPaste, prepareTerminalPaste, settleTerminalWrites, TerminalInputQueue } from "./terminal-input";
import { sanitizeTerminalTitle } from "./terminal-title";
import { followTyping } from "./command-history";
import { CommandHistory } from "./CommandHistory";
import { addRemoteCopy, noteTyping } from "./terminal-clipboard";
import { NO_PROMPT_MARKS, promptMarks } from "./terminal-marks";
import type { SearchQuery } from "./terminal-search";
import { TerminalSearchBar } from "./TerminalSearchBar";
import { terminalBufferText } from "./terminal-output";
import { transferItems } from "./terminal-transfer";
import { interfaceSizeAfterZoom, terminalFontSizeAfterZoom } from "./terminal-zoom";
import { focusConnectedTerminal } from "./terminal-focus";
import { clipboardShortcut, formatShortcut, fullScreenShortcut, matchesShortcut, usesMacShortcuts, fixedShortcuts, matchesTerminalShortcut, terminalShortcut, TWO_PANELS_SHORTCUT, WHERE_SHORTCUT } from "./keyboard-shortcuts";
import { createSshAuthHandler, type SshAuthEvent } from "./ssh-authentication";
import { NetworkTools } from "./NetworkTools";
import { RunOnHosts } from "./RunOnHosts";
import { AgentRequests } from "./AgentRequests";
import { AgentsDialog } from "./AgentsDialog";
import { NO_AGENTS, useAgents } from "./agents";
import { TunnelEditor, type TunnelDraft } from "./TunnelEditor";
import { TunnelsView } from "./TunnelsView";
import { useTunnels } from "./tunnels";
import { isOpen, targetOf, type PortForward, type SavedTunnel } from "./forwards";
import { retainOperationHistory } from "./operation-history";
import { layoutTerminalIds, neighborPane, paneBounds, resizePane, swapWithNextPane, updateLayoutRatio, type ArrowDirection, type SplitPath, type TerminalLayoutNode, type SplitAxis } from "./terminal-layout";
import { confirmAction, confirmSessionStartup, onQuestion, promptText } from "./text-prompt";
import { useAppearance } from "./appearance";
import { cachedTheme, lookClass, oppositeTheme, terminalAppearanceFromPrefs, terminalPaneStyle, terminalTheme } from "./theme";
import { folderDropPath, folderParent, startFolderDrag, startSessionDrag, type FolderDrop, type SessionDrop } from "./session-drag";
import { TipsDialog } from "./TipsDialog";
import { TransferBar } from "./TransferBar";
import { PasswordSources } from "./PasswordPicker";
import { renewPassword } from "./renew-password";
import { managerOf, SavedLoginsContext, type SavedLogin, withUsername } from "./saved-logins";
import { showSavedPassword } from "./credentials";
import { RemoteMonitorView, type MonitoredTerminal } from "./RemoteMonitor";
import type { MonitoringServer } from "./MonitoringServers";
import { copyText, readClipboardText } from "./clipboard";
import { DetachedDesktopWindows, type DetachedDesktopMessage, type DetachedDesktopOptions } from "./detached-desktop";
import { DetachedWindows, type DetachedMessage, type DetachedOptions } from "./detached-windows";
import { dropHitsPanel } from "./transfer-input";
import { useFileActions } from "./file-copy";
import { RemoteEditorModal } from "./RemoteEditor";
import { RemoteFilesView, SftpDock } from "./RemoteFiles";
import { TransferManagerView } from "./TransferPanel";
import type { FileEntry, RemoteTextDocument, SshTransferEvent, TransferProtocol, TransferState } from "./remote-files";
import { useFilesDock } from "./files-dock";
import { ownDrop, useDragOut } from "./drag-out";
import { useOwnEditor } from "./own-editor";
import { OwnEdits } from "./OwnEdits";
import { localFolder, useTerminalFolder } from "./terminal-folder";
import desktopPackage from "../package.json";
import { parseSessionAccents, sessionAccentOptions, type SessionAccent } from "./session-accents";
import { broadcastTargetLabels, clampSidebarWidth, folderTree, inFolder, movedFolder, normalizeFolder, orderSessions, placeSession, pushClosed, readUiPref, resolveGroupName, runBounded, sshSessionIdsByFolder, writeUiPref, groupHue, parsePinnedGroups, preapproveStartup, proxyApproval, startupPreapproved } from "./workspace-layout";
import { askToClose } from "./close-question";
import { ColdPane } from "./ColdPane";
import { connectedAgain, endOf } from "./connect-again";
import { EndedBar } from "./EndedBar";
import { EnvironmentLabel, FolderMarksDialog } from "./EnvironmentField";
import { GroupPicker, type GroupChoice } from "./GroupPicker";
import { confirmGuarded, environmentOf, folderValue, hueOf, iconOf, movedMarks, tinted, type Environment } from "./marks";
import { placeOf } from "./pane-place";
import { BroadcastHeading, EnvironmentStrip } from "./PaneStrip";
import { SessionIcon } from "./SessionIcon";
import { SessionImportDialog } from "./SessionImportDialog";
import { SessionRow, type SessionListItem } from "./SessionRow";
import { useSshConfigGroup } from "./ssh-config-group";
import type { TabDrop } from "./tab-drag";
import { joinTab, leaveSplit, neighborsOf, removeTab, replaceTab, showGrid, showTab, singleTab, type TabLayouts } from "./tab-layouts";
import { pinTab, placeTab, readTabOptions, writeTabOptions } from "./tab-options";
import { TabStrip } from "./TabStrip";
import { captureWorkspace, coldTab, openWorkspace, parseLastTabs, type Workspace } from "./workspaces";
import { WorkspacesDialog } from "./WorkspacesDialog";
import { Modal } from "./Modal";
import { approveSignIn } from "./sign-in-approval";
import {
  appendMacroAction,
  appendMacroRecordingInput,
  createRecordedMacroDraft,
  macroTargetsStillBound,
  MAX_MACRO_ACTIONS,
  pinMacroTargets,
  type MacroAction,
  type MacroApprovalPolicy,
  type MacroKey,
  type MacroRecord,
  type MacroRecordingState,
  type MacroTargetBinding,
} from "./macro-recording";
import { isCurrentSessionRequest } from "./session-request";
import { hostKeyHistory, hostKeyOwner, hostKeyQuestion, pinObservedHostKey, type ObservedHostKey } from "./host-key-trust";
import { acceptNetworkDiagnosticEvent, acceptNetworkDiagnosticResponse, beginNetworkDiagnostic, failNetworkDiagnosticStart, requestNetworkDiagnosticCancel, takePendingNetworkDiagnosticCancel, type NetworkDiagnosticRun } from "./network-diagnostic-lifecycle";
import { type AppSettings, type PortableVaultStatus, type TerminalPreferences, defaultSettings, settingsCommand } from "./settings-model";
import { type ConnectionTarget, type FtpConnectRequest, type QuickConnectPreset, type RemoteDesktopConnectRequest, type SaveAs, type SerialConnectRequest, type SshConnectRequest, type TelnetConnectRequest, requestFromSavedSession } from "./connection-requests";
import { IS_TAURI } from "./runtime";
import { type InstalledShell, shellName, useInstalledShells } from "./local-shells";
import { serialFrom } from "./serial";
import { type LocalShellChoice, type LocalTerminalTarget, type ReopenSpec, type TerminalOrigin, type TerminalStatus, type WorkspaceTerminal, connectionName, createWorkspaceTerminal, droppedTab, hasTerminal, isDetachedTab, nativeTerminal, reopenOf, localShellLabel, type DetachedSize } from "./workspace-terminal";
import { MenuButton, type MenuItem, MenuPopup } from "./Menu";
import { QuickConnectBox, QuickConnectDialog } from "./QuickConnect";
import type { SavedAuth, SavedSession } from "./saved-session";
import { SessionEditor } from "./SessionEditor";
import { allowsOldAlgorithms, proxyProgram, sshNotes } from "./ssh-options";
import { SettingsDialog } from "./SettingsDialog";
import { CrashNotice } from "./CrashNotice";
import { Messages, PastMessages } from "./Messages";
import { useMessages, type Notice } from "./past-messages";
import { StatusBar } from "./StatusBar";
import { WhereDialog } from "./WhereDialog";
import { STATE_WORDS, whereOf } from "./where";
import { shownFolder } from "./terminal-folder";
import { UpdateNotice } from "./UpdateNotice";
import { USUAL_UPDATES, useUpdates } from "./updates";
import { sanitizeTerminalErrorDetail } from "./terminal-session-close";
import { TerminalViewport } from "./TerminalView";
import { middleClickPastes, type TerminalBehavior } from "./terminal-behavior";
import type { TerminalPasteSource } from "./terminal-copy-paste";
import { KeyManager } from "./KeyManager";
import { SessionLogStatus } from "./SessionLogStatus";
import { terminalBufferHtml } from "./terminal-html";
import { createUnseenOutput } from "./unseen-output";
import { filterAndRankByFuzzyFields, inListOrder, type SearchMode } from "./fuzzy-search";
import { useSessionLogs } from "./session-logs";
import {
  Download,
  Bot,
  Activity,
  ArrowDownToLine,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CircleX,
  Command,
  FileText,
  ExternalLink,
  Folder,
  FolderOpen,
  Gauge,
  History,
  KeyRound,
  LoaderCircle,
  Wrench,
  Maximize2,
  MoreHorizontal,
  Minimize2,
  Moon,
  Network,
  PanelBottom,
  PanelLeftClose,
  PanelRight,
  Plus,
  Play,
  Radio,
  RefreshCw,
  ListChecks,
  Search,
  Server,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Square,
  Sun,
  Terminal as TerminalIcon,
  Trash2,
  X,
  type LucideIcon,
  Eye,
} from "lucide-react";
import { rightToLeft, t, tn } from "./i18n.ts";

type View = "terminal" | "files" | "tunnels" | "monitor" | "diagnostics" | "transfers" | "audit";

const NO_TUNNELS: SavedTunnel[] = [];
const NO_MONITORING_SERVERS: MonitoringServer[] = [];

type VaultBackend = "platform" | "portable";

const SAVE_COMMANDS = { ssh: "session_save_ssh", telnet: "session_save_telnet", serial: "session_save_serial", desktop: "session_save_remote_desktop", ftp: "session_save_ftp", web: "session_save_web" } as const;

// Persisted for "Restore tabs on next launch": saved-session ids and plain local shells only, never hosts or credentials.
type GroupRunItem = { id: string; name: string; status: "queued" | "connecting" | "new server" | "connected" | "failed" | "cancelled"; error?: SshConnectFailure };
const groupStatus = (status: GroupRunItem["status"]) => ({ queued: t("queued"), connecting: t("connecting"), "new server": t("new server"), connected: t("connected"), failed: t("failed"), cancelled: t("cancelled") })[status];
type GroupRun = { folder: string; items: GroupRunItem[]; running: boolean };
/** A session to open; with `tabId` it connects in a tab that waits for it. */
type GroupMember = { session: SavedSession; tabId?: string };
const memberId = ({ session, tabId }: GroupMember) => tabId ?? session.id;
const GROUP_OPEN_CONCURRENCY = 4;

type SplitDirection = "none" | "right" | "down";

function downloadDiagnosticReport(report: string) {
  const blob = new Blob([report], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `mobarust-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

type SessionBatchEdit = {
  ids: string[];
  folder?: string;
  username?: string;
  key?: Extract<SavedAuth, { kind: "privateKey" }>;
};

type OpenSshImportReport = {
  source: string;
  imported: SavedSession[];
  skippedHosts: string[];
  unsupportedDirectives: string[];
};

type SessionImportReport = {
  importedCount: number;
  skipped: string[];
};

type SessionListProblem = { message: string; canRestore: boolean };
type SessionListResponse = { sessions: SavedSession[]; problem: SessionListProblem | null };


type SnippetRecord = {
  id: string;
  title: string;
  description: string;
  command: string;
  tags: string[];
  variables: string[];
};

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function normalizeMacroRecord(record: MacroRecord): MacroRecord {
  return { ...record, approval: record.approval ?? "beforeRun" };
}

type SshConnectResponse = {
  terminalId: string;
  host: string;
};

type TelnetConnectResponse = {
  terminalId: string;
  host: string;
};

type SerialConnectResponse = {
  terminalId: string;
  device: string;
};

type AuditEventKind = "sessionOpened" | "connectionSucceeded" | "connectionFailed" | "disconnected" | "transferCompleted" | "transferFailed" | "commandRun";
type AuditProtocol = "SSH" | "FTP" | "WEB" | "SFTP" | "SCP" | "RDP" | "VNC" | "TELNET" | "SERIAL" | "LOCAL";
type AuditEvent = {
  id: string;
  timestamp: number;
  kind: AuditEventKind;
  sessionId?: string | null;
  protocol?: AuditProtocol | null;
};

type TcpCheckResult = {
  host: string;
  port: number;
  status: "open" | "closed" | "timed-out" | "failed";
};

type SshHostKeyInspection = {
  host: string;
  port: number;
  fingerprint: string;
};
type SshConnectFailure = { message: string; observedHostKey?: SshHostKeyInspection; refusedCredential?: string };

type NetworkScanEvent = {
  scanId: string;
  state: "running" | "completed" | "cancelled" | "failed";
  scanned: number;
  total: number;
  result?: TcpCheckResult | null;
  error?: string | null;
};

type PingResult = {
  host: string;
  reachable: boolean;
  elapsedMs: number;
  last_used_at?: number | null;
};

type TracerouteResult = {
  host: string;
  reached: boolean;
  hops: string[];
  elapsedMs: number;
};

type NetworkDiagnosticEvent = {
  operationId: string;
  kind: "ping" | "traceroute";
  state: "running" | "completed" | "cancelled" | "failed";
  ping?: PingResult | null;
  traceroute?: TracerouteResult | null;
  error?: string | null;
};

// Browser preview only: sample saved sessions so the tree and group opening can be exercised without the desktop runtime.
const previewSession = (id: string, name: string, protocol: string, hostname: string, username: string | null, folder: string, favorite = false): SavedSession => ({
  id, name, protocol, hostname, port: protocol === "LOCAL" ? 0 : 22, username, folder, jump_hosts: [], tags: [], favorite, startup_directory: null, startup_command: null, environment: [], notes: null, auth: { kind: "agent" },
});
const previewSavedSessions: SavedSession[] = [
  previewSession("preview-local", "Local workstation", "LOCAL", "localhost", null, "Local terminals", true),
  previewSession("preview-bastion", "Production bastion", "SSH", "bastion.example", "ops", "Production", true),
  ...[1, 2, 3, 4, 5, 6].map((n) => previewSession(`preview-web-${n}`, `web-0${n}`, "SSH", `10.0.1.${10 + n}`, "deploy", "Production/Web")),
  previewSession("preview-staging", "Staging cluster", "SSH", "staging.example", "dev", "Staging"),
  // Browser preview only: ?previewScale=N adds N generated sessions to measure large session trees.
  ...Array.from({ length: IS_TAURI ? 0 : Math.min(5000, Number(new URLSearchParams(globalThis.location?.search ?? "").get("previewScale")) || 0) }, (_, n) =>
    previewSession(`preview-scale-${n}`, `host-${n}`, "SSH", `10.${(n >> 8) & 255}.${n & 255}.1`, "ops", t("Fleet/Region {n}/Rack {n2}", { n: n % 8, n2: n % 40 }))),
];

function quickActions(keyboard: AppSettings["keyboard"], shells: InstalledShell[]): Array<{ label: string; hint: string; icon: LucideIcon; shell?: LocalShellChoice }> {
  const isWindows = typeof navigator !== "undefined" && navigator.platform.includes("Win");
  const shellActions = shells.map(({ shell }) => ({ label: t("New {shell} terminal", { shell: shellName(shell) }), hint: t("Local"), icon: TerminalIcon, shell }));
  return [
    { label: t("New local terminal"), hint: formatShortcut(keyboard.newTerminal), icon: TerminalIcon },
    ...shellActions,
    ...(isWindows ? [{ label: t("New WSL terminal"), hint: "Windows", icon: TerminalIcon }] : []),
    { label: t("New connection"), hint: formatShortcut(keyboard.quickConnect), icon: Network },
    { label: t("Open SFTP"), hint: "", icon: Folder },
    { label: t("Focus pane"), hint: formatShortcut(keyboard.focusPane), icon: PanelRight },
    { label: t("Settings"), hint: "", icon: Settings2 },
    { label: t("Credential vault"), hint: "", icon: KeyRound },
    { label: t("Snippets"), hint: "", icon: BookOpen },
    { label: t("Macros"), hint: formatShortcut(keyboard.openMacros), icon: Play },
    { label: t("Audit history"), hint: "", icon: History },
    { label: t("Command palette"), hint: formatShortcut(keyboard.commandPalette), icon: Command },
  ];
}

function auditProtocol(protocol: string | null | undefined): AuditProtocol | null {
  // SSH signs in for Mosh.
  const normalized = protocol === "mosh" ? "SSH" : protocol?.toUpperCase();
  return normalized === "SSH" || normalized === "FTP" || normalized === "WEB" || normalized === "SFTP" || normalized === "SCP" || normalized === "RDP" || normalized === "VNC" || normalized === "TELNET" || normalized === "SERIAL" || normalized === "LOCAL"
    ? normalized
    : null;
}

function TerminalLayoutView({
  node,
  terminals,
  themeOf,
  broadcastTargets,
  broadcastPaused,
  configuringBroadcast,
  renderPane,
  stripOf,
  leftOutBecause,
  onToggleTarget,
  onFocus,
  onPaneClick,
  onPaneMenu,
  onStartResize,
  onAdjustResize,
  onResetResize,
}: {
  node: TerminalLayoutNode;
  terminals: WorkspaceTerminal[];
  themeOf: (terminal: WorkspaceTerminal) => ITheme;
  broadcastTargets: readonly string[] | null;
  broadcastPaused: boolean;
  configuringBroadcast: boolean;
  renderPane: (terminal: WorkspaceTerminal) => ReactNode;
  stripOf: (terminal: WorkspaceTerminal) => ReactNode;
  /** Why a pane beside the targets gets no broadcast input, and whether the user can add it. */
  leftOutBecause: (terminal: WorkspaceTerminal) => { reason: string; canAdd: boolean };
  onToggleTarget: (terminalId: string) => void;
  onFocus: (terminalId: string) => void;
  onPaneClick: (terminalId: string) => void;
  onPaneMenu: (terminalId: string, x: number, y: number) => void;
  onStartResize: (event: ReactMouseEvent<HTMLDivElement>, path: SplitPath, direction: Exclude<SplitDirection, "none">) => void;
  onAdjustResize: (event: ReactKeyboardEvent<HTMLDivElement>, path: SplitPath, direction: Exclude<SplitDirection, "none">) => void;
  onResetResize: (path: SplitPath) => void;
}) {
  const targetLabels = broadcastTargets ? broadcastTargetLabels(terminals) : null;
  // Targets that share the area already stay where they are; others get a grid.
  const inPlace = !broadcastTargets || (node.kind === "split" && broadcastTargets.every((id) => layoutTerminalIds(node).includes(id)));
  const visibleBounds = inPlace ? paneBounds(node) : null;

  const renderGuides = (current: TerminalLayoutNode, path: SplitPath): ReactNode => {
    if (current.kind === "pane") return <div key={`slot-${current.terminalId}`} />;
    const dividerPath = path;
    const gridStyle = current.direction === "right"
      ? { gridTemplateColumns: `minmax(0, ${current.ratio}%) 1px minmax(0, ${100 - current.ratio}%)` }
      : { gridTemplateRows: `minmax(0, ${current.ratio}%) 1px minmax(0, ${100 - current.ratio}%)` };
    return <div key={`split-${path.join("-") || "root"}`} className={`terminal-layout-split terminal-layout-split-${current.direction}`} style={gridStyle}>
      {renderGuides(current.first, [...path, "first"])}
      <div
        className={`terminal-split-divider terminal-split-divider-${current.direction}`}
        role="separator"
        aria-orientation={current.direction === "right" ? "vertical" : "horizontal"}
        tabIndex={0}
        aria-label={t("Resize split panes")}
        aria-valuemin={20}
        aria-valuemax={80}
        aria-valuenow={Math.round(current.ratio)}
        onMouseDown={(event) => onStartResize(event, dividerPath, current.direction)}
        onDoubleClick={() => onResetResize(dividerPath)}
        onKeyDown={(event) => onAdjustResize(event, dividerPath, current.direction)}
      />
      {renderGuides(current.second, [...path, "second"])}
    </div>;
  };

  return <div className={`terminal-layout-root${inPlace ? "" : " broadcast-grid"}`} style={broadcastTargets && !inPlace ? { "--broadcast-columns": broadcastTargets.length <= 3 ? broadcastTargets.length : Math.ceil(Math.sqrt(broadcastTargets.length)) } as CSSProperties : undefined} inert={configuringBroadcast} aria-label={broadcastTargets ? t("Broadcast terminals") : undefined} role={broadcastTargets ? "group" : undefined}>
    {terminals.map((terminal) => {
      const bounds = visibleBounds?.get(terminal.id);
      const receiving = broadcastTargets?.includes(terminal.id);
      const visible = Boolean(bounds || receiving);
      const style = bounds ? {
        left: `${bounds.left}%`,
        top: `${bounds.top}%`,
        width: `${bounds.width}%`,
        height: `${bounds.height}%`,
      } : undefined;
      const colors = hasTerminal(terminal.remoteProtocol) ? terminalPaneStyle(themeOf(terminal)) : undefined;
      return <div key={`pane-${terminal.id}`} data-pane-id={terminal.id} className={`terminal-pane terminal-layout-pane ${visible ? "active" : "terminal-pane-hidden"}${receiving ? " broadcast-pane" : ""}`} style={visible ? { ...style, ...colors } : undefined} aria-hidden={!visible} onMouseDown={() => onFocus(terminal.id)} onFocusCapture={() => onFocus(terminal.id)} onClick={() => onPaneClick(terminal.id)} onContextMenu={(event) => { if (hasTerminal(terminal.remoteProtocol)) { event.preventDefault(); onPaneMenu(terminal.id, event.clientX, event.clientY); } }}>
        {renderPane(terminal)}
        {visible && stripOf(terminal)}
        {broadcastTargets && visible && (() => {
          const { reason, canAdd } = leftOutBecause(terminal);
          return <BroadcastHeading label={targetLabels?.get(terminal.id) ?? terminal.label} detail={terminal.remoteHost ?? t("Local shell")} receiving={Boolean(receiving)} paused={broadcastPaused} reason={reason} onToggle={inPlace && (receiving || canAdd) ? () => onToggleTarget(terminal.id) : undefined} />;
        })()}
      </div>;
    })}
    {inPlace && node.kind === "split" && <div className="terminal-layout-guides">{renderGuides(node, [])}</div>}
  </div>;
}

function App() {
  const [activeView, setActiveView] = useState<View>("terminal");
  const [terminalTabs, setTerminalTabs] = useState<WorkspaceTerminal[]>(() => [createWorkspaceTerminal()]);
  const [activeTerminalId, setActiveTerminalId] = useState("");
  // The ref is the newest state, for several changes in one event.
  const tabLayoutsRef = useRef<TabLayouts>(singleTab(""));
  const [tabLayouts, setTabLayouts] = useState(tabLayoutsRef.current);
  const terminalLayout = tabLayouts.shown;
  const changeLayouts = useCallback((change: (current: TabLayouts) => TabLayouts) => {
    tabLayoutsRef.current = change(tabLayoutsRef.current);
    setTabLayouts(tabLayoutsRef.current);
  }, []);
  const setTerminalLayout = useCallback((change: (current: TerminalLayoutNode) => TerminalLayoutNode) => changeLayouts((current) => ({ ...current, shown: change(current.shown) })), [changeLayouts]);
  const [tabOptions, setTabOptions] = useState(readTabOptions);
  const [workspacesOpen, setWorkspacesOpen] = useState(false);
  const [currentWorkspaceId, setCurrentWorkspaceId] = useState<string | null>(null);
  const [markedFolder, setMarkedFolder] = useState<string | null>(null);
  const [terminalSearchOpen, setTerminalSearchOpen] = useState(false);
  const [terminalSearchQuery, setTerminalSearchQuery] = useState<SearchQuery>({ text: "", regex: false, caseSensitive: false });
  const [search, setSearch] = useState("");
  const sessionSearchRef = useRef<HTMLInputElement>(null);
  const [searchModes, setSearchModes] = useState<SearchMode[]>([]);
  const [searchMatchCase, setSearchMatchCase] = useState(false);
  const toggleSearchMode = useCallback((mode: SearchMode) => {
    setSearchModes((current) => current.includes(mode) ? current.filter((item) => item !== mode) : [...current, mode]);
  }, []);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickConnect, setQuickConnect] = useState<QuickConnectPreset | null>(null);
  const [wslTerminalOpen, setWslTerminalOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [tipsOpen, setTipsOpen] = useState(() => readUiPref("tipsSeen") !== "1" || readUiPref("tipsEveryStart") === "1");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsPage, setSettingsPage] = useState<string>();
  const openSettings = (page?: string) => { setSettingsError(null); setSettingsPage(page); setSettingsOpen(true); };
  const [credentialsOpen, setCredentialsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [snippetsOpen, setSnippetsOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [macrosOpen, setMacrosOpen] = useState(false);
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [activeBroadcastTargets, setActiveBroadcastTargets] = useState<readonly string[] | null>(null);
  const [broadcastPaused, setBroadcastPaused] = useState(false);
  const broadcastEnabled = activeBroadcastTargets !== null;
  const [broadcastTargetIds, setBroadcastTargetIds] = useState<string[]>([]);
  const [broadcastFocusId, setBroadcastFocusId] = useState("");
  const [macroRun, setMacroRun] = useState<{ title: string; step: number; total: number; targets: string[] } | null>(null);
  const [macroRecording, setMacroRecording] = useState<MacroRecordingState | null>(null);
  const [recordedMacroDraft, setRecordedMacroDraft] = useState<MacroRecord | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => ({ ...defaultSettings, general: { ...defaultSettings.general, theme: cachedTheme() } }));
  const { look, terminalAppearance, updateTerminalAppearance, terminalFont } = useAppearance(settings.general.theme);
  const { colorTheme } = look;
  const minimumContrastRatio = look.highContrast ? 7 : 1;
  const [themeSaving, setThemeSaving] = useState(false);
  const settingsRef = useRef(settings);
  const zoomPersistTimerRef = useRef<number | null>(null);
  const [portableVaultStatus, setPortableVaultStatus] = useState<PortableVaultStatus | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [sessionListError, setSessionListError] = useState<SessionListProblem | null>(null);
  const [sessionNotice, setSessionNotice] = useState<Notice | null>(null);
  const pastMessages = useMessages(connectionError, sessionNotice);
  const clearError = useCallback(() => setConnectionError(null), []);
  const clearNotice = useCallback(() => setSessionNotice(null), []);
  const [messagesOpen, setMessagesOpen] = useState(false);
  const [whereOpen, setWhereOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => typeof window === "undefined" || !window.matchMedia("(max-width: 720px)").matches);
  const [sidebarWidth, setSidebarWidth] = useState(() => clampSidebarWidth(Number(readUiPref("sidebarWidth") ?? 260)));
  const sftpDockRef = useRef<HTMLDivElement>(null);
  const [railOpen, setRailOpen] = useState(() => readUiPref("railOpen") === "1");
  const [focusMode, setFocusMode] = useState(false);
  const [closedTabs, setClosedTabs] = useState<ReopenSpec[]>([]);
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number; inTerminal?: boolean; choose?: "beside" | "color" } | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set(parsePinnedGroups(readUiPref("collapsedFolders"), 1000)));
  useEffect(() => writeUiPref("collapsedFolders", JSON.stringify([...collapsedFolders])), [collapsedFolders]);
  const [createdFolders, setCreatedFolders] = useState<string[]>(() => parsePinnedGroups(readUiPref("folders"), 1000));
  useEffect(() => writeUiPref("folders", JSON.stringify(createdFolders)), [createdFolders]);
  const [sessionOrder, setSessionOrder] = useState<string[]>(() => parsePinnedGroups(readUiPref("sessionOrder"), 10_000));
  useEffect(() => writeUiPref("sessionOrder", JSON.stringify(sessionOrder)), [sessionOrder]);
  const [folderOrder, setFolderOrder] = useState<string[]>(() => parsePinnedGroups(readUiPref("folderOrder"), 10_000));
  useEffect(() => writeUiPref("folderOrder", JSON.stringify(folderOrder)), [folderOrder]);
  const [treeMenu, setTreeMenu] = useState<TreeMenu | null>(null);
  const [pinnedGroups, setPinnedGroups] = useState<string[]>(() => parsePinnedGroups(readUiPref("pinnedGroups")));
  const togglePinnedGroup = useCallback((path: string) => setPinnedGroups((current) => {
    const next = current.includes(path) ? current.filter((item) => item !== path) : [...current, path];
    writeUiPref("pinnedGroups", JSON.stringify(next));
    return next;
  }), []);
  const [groupRun, setGroupRun] = useState<GroupRun | null>(null);
  const groupCancelRef = useRef(false);
  const [sessionImportOpen, setSessionImportOpen] = useState(false);
  const [groupPickScope, setGroupPickScope] = useState<{ path: string; ids: string[] } | { path: null } | null>(null);
  const groupMembersRef = useRef(new Map<string, GroupMember>());
  const [restoreTabs, setRestoreTabs] = useState(() => readUiPref("restoreTabs") === "1");
  const sessionsLoadedRef = useRef(!IS_TAURI);
  const sessionListRequestRef = useRef(0);
  const tabsRestoredRef = useRef(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [appVersion, setAppVersion] = useState(desktopPackage.version);
  const [sessionRows, setSessionRows] = useState<SessionListItem[]>(() => IS_TAURI ? [] : previewSavedSessions.map(toSessionListItem));
  const [recentOnly, setRecentOnly] = useState(false);
  const [savedSessions, setSavedSessions] = useState<SavedSession[]>(IS_TAURI ? [] : previewSavedSessions);
  const savedSessionsRef = useRef(savedSessions);
  useEffect(() => { savedSessionsRef.current = savedSessions; }, [savedSessions]);
  const [snippets, setSnippets] = useState<SnippetRecord[]>([]);
  const [macros, setMacros] = useState<MacroRecord[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [editingSession, setEditingSession] = useState<SavedSession | null>(null);
  const [sessionAccents, setSessionAccents] = useState(() => parseSessionAccents(readUiPref("sessionAccents")));
  useEffect(() => writeUiPref("sessionAccents", JSON.stringify([...sessionAccents])), [sessionAccents]);
  const updateSessionAccent = useCallback((id: string, accent: SessionAccent) => {
    setSessionAccents((current) => {
      const next = new Map(current);
      if (accent === "default") next.delete(id);
      else next.set(id, accent);
      return next;
    });
  }, []);
  const { path: sshConfigPath, sessions: configSessions, choose: chooseSshConfig } = useSshConfigGroup(setConnectionError);
  const configSessionsRef = useRef(configSessions);
  useEffect(() => { configSessionsRef.current = configSessions; }, [configSessions]);
  const [batchEditorOpen, setBatchEditorOpen] = useState(false);
  const batchEditorButtonRef = useRef<HTMLButtonElement>(null);
  const [remotePath, setRemotePath] = useState(".");
  const [withoutSftp, setWithoutSftp] = useState(false);
  const [filesFollowTerminal, setFilesFollowTerminal] = useState(() => readUiPref("filesFollowTerminal") !== "0");
  const [twoPanels, setTwoPanels] = useState(() => readUiPref("twoPanels") === "1");
  const [remoteEntries, setRemoteEntries] = useState<FileEntry[]>([]);
  const [remoteListingSessionId, setRemoteListingSessionId] = useState<string | null>(null);
  const [remoteDirectoryError, setRemoteDirectoryError] = useState<string | null>(null);
  const [editingRemoteFile, setEditingRemoteFile] = useState<{ sessionId: string; document: RemoteTextDocument; stillConnected: () => boolean } | null>(null);
  const [remoteEditorQuitBlocked, setRemoteEditorQuitBlocked] = useState(false);
  const [sftpStatus, setSftpStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [localDropActive, setLocalDropActive] = useState(false);
  const [transfers, setTransfers] = useState<SshTransferEvent[]>([]);
  const [runOnHosts, setRunOnHosts] = useState<string[] | null>(null);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [tunnelDraft, setTunnelDraft] = useState<TunnelDraft | null>(null);
  const remoteDirectoryRequestRef = useRef(0);
  const remoteFileOpenRequestRef = useRef(0);
  const remoteSessionIdRef = useRef<string | null>(null);
  const [networkHost, setNetworkHost] = useState("");
  const [networkPort, setNetworkPort] = useState("22");
  const [networkTimeout, setNetworkTimeout] = useState(() => String(settings.network.diagnosticTimeoutMs));
  const [networkStatus, setNetworkStatus] = useState<"idle" | "running" | "ready" | "error">("idle");
  const [networkAddresses, setNetworkAddresses] = useState<string[]>([]);
  const [networkResult, setNetworkResult] = useState<TcpCheckResult | null>(null);
  const [networkFingerprint, setNetworkFingerprint] = useState<SshHostKeyInspection | null>(null);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [networkDiagnosticKind, setNetworkDiagnosticKind] = useState<"ping" | "traceroute" | null>(null);
  const [networkDiagnosticStatus, setNetworkDiagnosticStatus] = useState<"idle" | "running" | "completed" | "cancelled" | "failed">("idle");
  const [networkPingResult, setNetworkPingResult] = useState<PingResult | null>(null);
  const [networkTracerouteResult, setNetworkTracerouteResult] = useState<TracerouteResult | null>(null);
  const [networkTraceMaxHops, setNetworkTraceMaxHops] = useState("8");
  const [networkScanId, setNetworkScanId] = useState<string | null>(null);
  const [networkScanStatus, setNetworkScanStatus] = useState<"idle" | "running" | "completed" | "cancelled" | "failed">("idle");
  const [networkScanStart, setNetworkScanStart] = useState("1");
  const [networkScanEnd, setNetworkScanEnd] = useState("1024");
  const [networkScanConcurrency, setNetworkScanConcurrency] = useState(() => String(settings.network.scanConcurrency));
  useEffect(() => {
    setNetworkTimeout(String(settings.network.diagnosticTimeoutMs));
    setNetworkScanConcurrency(String(settings.network.scanConcurrency));
  }, [settings.network.diagnosticTimeoutMs, settings.network.scanConcurrency]);
  const [networkScanScanned, setNetworkScanScanned] = useState(0);
  const [networkScanTotal, setNetworkScanTotal] = useState(0);
  const [networkScanResults, setNetworkScanResults] = useState<TcpCheckResult[]>([]);
  const networkScanIdRef = useRef<string | null>(null);
  const networkDiagnosticRunRef = useRef<NetworkDiagnosticRun>({ generation: 0, currentId: null, finishedId: null, ignoredId: null, starting: false, cancelRequested: false });
  const nativeTerminalIdsRef = useRef(new Map<string, string>());
  const terminalInputQueueRef = useRef(new TerminalInputQueue());
  const terminalInstancesRef = useRef(new Map<string, { terminal: Terminal }>());
  const selectedTerminalIdRef = useRef("");
  const activeTerminalIdRef = useRef("");
  /** Saved sessions that connect in the tab that waits for them, without showing it. */
  const connectingInPlaceRef = useRef(new Set<string>());
  const terminalTabsRef = useRef(terminalTabs);
  const terminalConnectedAtRef = useRef(new Map<string, number>());
  const closeTerminalRef = useRef<(id: string) => void>(() => undefined);
  const reconnectTerminalRef = useRef<(id: string) => Promise<void>>(() => Promise.resolve());
  /** Until then Enter closes no ended tab. People press it again and again when a line hangs. */
  const enterWaitsRef = useRef(-Infinity);
  const broadcastTargetsRef = useRef<readonly string[] | null>(null);
  const broadcastPausedRef = useRef(false);
  const macroRecordingRef = useRef<MacroRecordingState | null>(macroRecording);
  const macroCancelRef = useRef(false);
  const macroRunRef = useRef<{ title: string; step: number; total: number; targets: string[] } | null>(null);
  const terminalAuditStateRef = useRef(new Map<string, TerminalStatus>());
  const terminalGenerationsRef = useRef(new Map<string, number>());
  const terminalBellAtRef = useRef(new Map<string, number>());
  const [unseenTabs, setUnseenTabs] = useState<ReadonlySet<string>>(new Set());
  const [unseenOutput] = useState(() => createUnseenOutput(setUnseenTabs));
  const transferAuditStateRef = useRef(new Map<string, TransferState>());
  const splitResizeRef = useRef<{ direction: Exclude<SplitDirection, "none">; frame: HTMLElement; path: SplitPath } | null>(null);
  terminalTabsRef.current = terminalTabs;
  activeTerminalIdRef.current = activeTerminalId;
  settingsRef.current = settings;
  macroRecordingRef.current = macroRecording;
  macroRunRef.current = macroRun;

  const setBroadcast = useCallback((targets: readonly string[] | null) => {
    // Each activation owns its pending input, even when the chosen IDs are identical.
    const snapshot = targets?.length ? [...targets] : null;
    broadcastTargetsRef.current = snapshot;
    broadcastPausedRef.current = false;
    setBroadcastPaused(false);
    setActiveBroadcastTargets(snapshot);
  }, []);

  const pauseBroadcast = useCallback((targets: readonly string[]) => {
    if (broadcastTargetsRef.current !== targets || broadcastPausedRef.current) return;
    broadcastPausedRef.current = true;
    setBroadcastPaused(true);
  }, []);

  const stopBroadcast = useCallback((notice = t("Broadcast stopped. Queued broadcast input was cancelled.")) => {
    if (!broadcastTargetsRef.current) return;
    setBroadcast(null);
    setSessionNotice(notice);
  }, [setBroadcast]);

  /** The mark of the session behind a tab, when it asks before risky actions. */
  const guardOf = useCallback((id: string) => {
    const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
    const environment = tab && environmentOf(savedSessionsRef.current.find((session) => session.id === (tab.savedId ?? tab.profileId)), settingsRef.current.folderMarks);
    return environment?.guarded ? environment : undefined;
  }, []);
  const guardOfConnection = useCallback((remoteId: string | null) => {
    const tab = terminalTabsRef.current.find((terminal) => remoteId && terminal.remoteSessionId === remoteId);
    return tab && guardOf(tab.id);
  }, [guardOf]);
  const confirmServerRisk = useCallback((what: string, accept: string, remoteId = remoteSessionIdRef.current) => confirmGuarded(guardOfConnection(remoteId), what, accept), [guardOfConnection]);

  const requestTerminalFocus = useCallback((workspaceId: string) => {
    const instance = terminalInstancesRef.current.get(workspaceId);
    if (!instance) return document.querySelector<HTMLElement>(`[data-pane-id="${workspaceId}"] .terminal-cold button, [data-pane-id="${workspaceId}"] .desktop-typing`)?.focus();
    focusConnectedTerminal(instance.terminal, () =>
      selectedTerminalIdRef.current === workspaceId
      && terminalInstancesRef.current.get(workspaceId) === instance
      // An ended one waits for a key as well: R or Enter.
      && ["connected", "closed", "error"].includes(terminalAuditStateRef.current.get(workspaceId) ?? ""),
    );
  }, []);

  const focusDetachedRef = useRef<(id: string) => void>(() => undefined);
  const showTerminalTab = useCallback((id: string) => {
    const tab = terminalTabsRef.current.find((item) => item.id === id);
    if (tab && isDetachedTab(tab)) {
      focusDetachedRef.current(id);
      return;
    }
    const targets = broadcastTargetsRef.current;
    const shown = layoutTerminalIds(tabLayoutsRef.current.shown);
    if (targets && (targets.includes(id) || (shown.includes(id) && targets.every((target) => shown.includes(target))))) {
      setBroadcastFocusId(id);
    } else {
      stopBroadcast();
      activeTerminalIdRef.current = id;
      setActiveTerminalId(id);
      changeLayouts((current) => showTab(current, id));
    }
    setActiveView("terminal");
    // Opening a tab means typing in it next, even when a search box opened it.
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && !focused.closest("dialog")) focused.blur();
    window.requestAnimationFrame(() => requestTerminalFocus(id));
  }, [changeLayouts, requestTerminalFocus, stopBroadcast]);

  const closeTips = () => {
    setTipsOpen(false);
    writeUiPref("tipsSeen", "1");
    window.requestAnimationFrame(() => requestTerminalFocus(selectedTerminalIdRef.current));
  };

  const closeBroadcastSettings = useCallback(() => {
    setBroadcastOpen(false);
    window.requestAnimationFrame(() => requestTerminalFocus(selectedTerminalIdRef.current));
  }, [requestTerminalFocus]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 720px)");
    const syncSidebarToViewport = () => setSidebarOpen(!mediaQuery.matches);
    syncSidebarToViewport();
    mediaQuery.addEventListener("change", syncSidebarToViewport);
    return () => mediaQuery.removeEventListener("change", syncSidebarToViewport);
  }, []);

  useEffect(() => {
    const onPointerMove = (event: MouseEvent) => {
      const resize = splitResizeRef.current;
      if (!resize) return;
      const bounds = resize.frame.getBoundingClientRect();
      const position = resize.direction === "right"
        ? event.clientX - bounds.left
        : event.clientY - bounds.top;
      const length = resize.direction === "right" ? bounds.width : bounds.height;
      if (length <= 0) return;
      const ratio = Math.max(20, Math.min(80, (position / length) * 100));
      setTerminalLayout((current) => updateLayoutRatio(current, resize.path, ratio));
    };
    const onPointerUp = () => {
      splitResizeRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    window.addEventListener("mousemove", onPointerMove);
    window.addEventListener("mouseup", onPointerUp);
    return () => {
      window.removeEventListener("mousemove", onPointerMove);
      window.removeEventListener("mouseup", onPointerUp);
      onPointerUp();
    };
  }, [setTerminalLayout]);

  const attachedTabs = useMemo(() => terminalTabs.filter((terminal) => !isDetachedTab(terminal)), [terminalTabs]);
  const detachedTabs = useMemo(() => terminalTabs.filter(isDetachedTab), [terminalTabs]);
  const focusedTerminalId = activeBroadcastTargets ? broadcastFocusId : activeTerminalId;
  const focusedTab = terminalTabs.find((terminal) => terminal.id === focusedTerminalId);
  const activeTerminal = (focusedTab && (!isDetachedTab(focusedTab) || activeBroadcastTargets?.includes(focusedTab.id)) ? focusedTab : undefined) ?? attachedTabs[0];
  const shownTabs = [...(activeBroadcastTargets ?? layoutTerminalIds(terminalLayout)), ...terminalTabs.filter((terminal) => terminal.detached).map((terminal) => terminal.id)].join(" ");
  useEffect(() => unseenOutput.show(shownTabs.split(" ")), [shownTabs, unseenOutput]);
  const selectedTerminalId = activeTerminal?.id ?? "";
  selectedTerminalIdRef.current = selectedTerminalId;
  const remoteSessionId = activeTerminal?.remoteSessionId ?? null;
  const activeNativeId = activeTerminal && nativeTerminalIdsRef.current.get(activeTerminal.id);
  remoteSessionIdRef.current = remoteSessionId;
  const remoteProtocol = activeTerminal?.remoteProtocol ?? null;
  const remoteHost = activeTerminal?.remoteHost ?? null;
  const terminalStatus = activeTerminal?.status ?? "closed";
  const savedOfTab = savedSessions.find((session) => session.id === (activeTerminal?.savedId ?? activeTerminal?.profileId));
  const where = activeTerminal && whereOf(activeTerminal, savedOfTab);
  const hasSshSession = remoteProtocol === "ssh" && !!remoteSessionId;
  const savedFilesChoice = savedOfTab?.options?.ssh?.files;
  const activeTerminalInstance = useCallback(() => terminalInstancesRef.current.get(selectedTerminalId)?.terminal, [selectedTerminalId]);
  const [sftpDockOpen, toggleSftpDock] = useFilesDock(selectedTerminalId, savedFilesChoice ?? settings.files.panel ?? undefined, activeTerminalInstance);
  const sftpDockVisible = hasSshSession && sftpDockOpen && activeView === "terminal" && !focusMode && !broadcastEnabled;
  const isFtp = remoteProtocol === "ftp" && !!remoteSessionId;
  const filesInTab = isFtp && activeView === "terminal";
  const remoteFilesVisible = sftpDockVisible || filesInTab || ((hasSshSession || isFtp) && activeView === "files");

  const environmentOfTab = useCallback((terminal: WorkspaceTerminal) => environmentOf(savedSessions.find((session) => session.id === (terminal.savedId ?? terminal.profileId)), settings.folderMarks), [savedSessions, settings.folderMarks]);
  /** What the user chose for one terminal: in its menu, in its saved session, then in the settings. */
  const behaviorOf = useCallback((terminal: WorkspaceTerminal): TerminalBehavior => {
    const options = savedSessions.find((session) => session.id === (terminal.savedId ?? terminal.profileId))?.options;
    return {
      copyOnSelect: settings.terminal.copyOnSelect,
      rightClickPaste: IS_TAURI && terminalAppearance.rightClickPaste,
      middleClickPaste: IS_TAURI && middleClickPastes(settings.terminal.middleClickPaste),
      ctrlCopyPaste: settings.terminal.ctrlCopyPaste ?? false,
      confirmMultilinePaste: settings.general.confirmMultilinePaste,
      confirmEveryPaste: environmentOfTab(terminal)?.guarded,
      highlighting: { set: terminal.highlight ?? options?.highlight ?? settings.highlight.set, rules: settings.highlight.rules },
    };
  }, [environmentOfTab, savedSessions, settings.general.confirmMultilinePaste, settings.highlight, settings.terminal, terminalAppearance.rightClickPaste]);
  const themeOf = useCallback((terminal: WorkspaceTerminal) => {
    const options = savedSessions.find((session) => session.id === (terminal.savedId ?? terminal.profileId))?.options;
    const theme = terminalTheme([options?.color_scheme, terminalAppearance.palette], look, settings.colorSchemes);
    const environment = environmentOfTab(terminal);
    return environment?.tint ? { ...theme, background: tinted(theme.background, environment) } : theme;
  }, [environmentOfTab, look, savedSessions, settings.colorSchemes, terminalAppearance.palette]);
  const detachedOptions = useCallback((terminal: WorkspaceTerminal): DetachedOptions => ({
    label: terminal.label,
    look,
    font: terminalAppearance.font,
    terminal: { fontSize: settings.appearance.fontSize, fontFamily: terminalFont, cursorBlink: settings.terminal.cursorBlink, scrollback: settings.terminal.scrollbackLines, theme: themeOf(terminal), minimumContrastRatio },
    behavior: behaviorOf(terminal),
    findKeys: settings.keyboard.searchTerminal,
    transferId: terminal.remoteSessionId,
    environment: environmentOfTab(terminal),
    place: placeOf(terminal),
    ended: endOf(terminal),
  }), [behaviorOf, environmentOfTab, look, minimumContrastRatio, settings.appearance.fontSize, settings.keyboard.searchTerminal, settings.terminal, terminalAppearance.font, terminalFont, themeOf]);
  const detachedWindowsRef = useRef<DetachedWindows | null>(null);
  const detachedDesktopWindowsRef = useRef<DetachedDesktopWindows | null>(null);
  const desktopKeepAliveRefs = useRef(new Map<string, { current: boolean }>());
  const desktopAttachSessionIdsRef = useRef(new Map<string, string>());
  const desktopTunnelsRef = useRef(new Map<string, { id: string; port: number }>());
  const getDesktopKeepAliveRef = useCallback((id: string) => {
    let ref = desktopKeepAliveRefs.current.get(id);
    if (!ref) {
      ref = { current: false };
      desktopKeepAliveRefs.current.set(id, ref);
    }
    return ref;
  }, []);
  const handleDesktopTunnelChange = useCallback((workspaceId: string, tunnel: { id: string; port: number } | null) => {
    if (tunnel) desktopTunnelsRef.current.set(workspaceId, tunnel);
    else desktopTunnelsRef.current.delete(workspaceId);
  }, []);
  const detachedDesktopOptions = useCallback((terminal: WorkspaceTerminal): DetachedDesktopOptions | null => {
    if (terminal.reopen?.kind !== "desktop") return null;
    return {
      label: terminal.label,
      look,
      environment: environmentOfTab(terminal),
      place: placeOf(terminal),
      request: terminal.reopen.request,
      desktopOptions: terminal.reopen.options,
    };
  }, [environmentOfTab, look]);
  const desktopProxyRef = useRef({
    stopTunnel: (id: string) => tunnels.stopSaved(id),
    onMessage: (() => undefined) as (workspaceId: string, sessionId: string, message: Exclude<DetachedDesktopMessage, { kind: "ready" } | { kind: "attach" }>) => void,
  });
  useEffect(() => {
    desktopProxyRef.current = {
      stopTunnel: (id: string) => tunnels.stopSaved(id),
      onMessage: (workspaceId, sessionId, message) => {
        const tab = terminalTabsRef.current.find((item) => item.id === workspaceId);
        if (message.kind === "notice") {
          setSessionNotice(message.message);
          return;
        }
        if (message.kind === "needsMainWindow") {
          detachedDesktopWindowsRef.current?.close(workspaceId);
          return;
        }
        if (message.kind === "cancelFiles") {
          void invoke("remote_desktop_save_files", { sessionId, folder: null }).catch(() => undefined);
          return;
        }
        if (message.kind === "sendFiles") {
          void invoke<string[]>("local_pick_upload_paths", { kind: "files" }).then((paths) => {
            if (!paths.length) return;
            return invoke("remote_desktop_offer_files", { sessionId, paths }).then(() => {
              setSessionNotice(tn(paths.length, "The file is ready. Paste in a folder of the remote computer.", "{n} files are ready. Paste in a folder of the remote computer."));
            });
          }).catch((error) => setSessionNotice(error instanceof Error ? error.message : String(error)));
          return;
        }
        if (message.kind === "saveFiles") {
          void invoke<string | null>("local_pick_folder", { title: t("Save the remote files in") }).then((folder) => {
            if (folder) return invoke("remote_desktop_save_files", { sessionId, folder });
          }).catch((error) => setSessionNotice(error instanceof Error ? error.message : String(error)));
          return;
        }
        if (message.kind === "openOutside" && tab?.reopen?.kind === "desktop") {
          const { request, options } = tab.reopen;
          const tunnel = desktopTunnelsRef.current.get(workspaceId);
          if (options.through && !tunnel?.port) {
            setSessionNotice(t("Connect first. The other program goes through the SSH session of this tab."));
            return;
          }
          void invoke("remote_desktop_system_client", {
            request: {
              ...request,
              trustedCertificate: options.trusted_certificate,
              keyboardLayout: options.keyboard_layout,
              viewOnly: options.view_only,
              tunnelPort: tunnel?.port,
            },
          }).catch((error) => setSessionNotice(error instanceof Error ? error.message : String(error)));
        }
      },
    };
  });
  useEffect(() => {
    if (!IS_TAURI) return;
    const windows = new DetachedDesktopWindows({
      onMessage: (workspaceId, sessionId, message) => desktopProxyRef.current.onMessage(workspaceId, sessionId, message),
      onAttach: (workspaceId, sessionId) => {
        getDesktopKeepAliveRef(workspaceId).current = false;
        desktopAttachSessionIdsRef.current.set(workspaceId, sessionId);
        setTerminalTabs((tabs) => tabs.map((terminal) => terminal.id === workspaceId ? { ...terminal, detachedDesktop: undefined } : terminal));
        changeLayouts((current) => showTab(current, workspaceId));
        activeTerminalIdRef.current = workspaceId;
        setActiveTerminalId(workspaceId);
      },
      onError: (workspaceId, message) => {
        getDesktopKeepAliveRef(workspaceId).current = false;
        setConnectionError(t("The remote desktop window could not be opened: {message}", { message }));
      },
    });
    detachedDesktopWindowsRef.current = windows;
    return () => windows.dispose();
  }, [changeLayouts, getDesktopKeepAliveRef]);
  const detachedActionsRef = useRef({ detachedOptions, onMessage: (() => undefined) as (id: string, message: DetachedMessage) => void });
  useEffect(() => {
    if (!IS_TAURI) return;
    const windows = new DetachedWindows({
      source: (id) => {
        const instance = terminalInstancesRef.current.get(id);
        const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
        return instance && tab ? { terminal: instance.terminal, options: detachedActionsRef.current.detachedOptions(tab) } : null;
      },
      onMessage: (id, message) => detachedActionsRef.current.onMessage(id, message),
      onAttach: (id) => {
        setTerminalTabs((tabs) => tabs.map((terminal) => terminal.id === id ? { ...terminal, detached: undefined } : terminal));
        changeLayouts((current) => showTab(current, id));
        activeTerminalIdRef.current = id;
        setActiveTerminalId(id);
        window.requestAnimationFrame(() => requestTerminalFocus(id));
      },
      onError: (_id, message) => setConnectionError(t("The terminal window could not be opened: {message}", { message })),
    });
    detachedWindowsRef.current = windows;
    return () => windows.dispose();
  }, [changeLayouts, requestTerminalFocus]);
  useEffect(() => {
    const windows = detachedWindowsRef.current;
    if (windows) {
      windows.keepOnly(new Set(terminalTabs.map((terminal) => terminal.id)));
      for (const terminal of terminalTabs) if (terminal.detached) windows.update(terminal.id, detachedOptions(terminal));
    }
    const desktopWindows = detachedDesktopWindowsRef.current;
    if (desktopWindows) {
      desktopWindows.keepOnly(new Set(terminalTabs.map((terminal) => terminal.id)));
      for (const terminal of terminalTabs) {
        if (!terminal.detachedDesktop) continue;
        const options = detachedDesktopOptions(terminal);
        if (options) desktopWindows.update(terminal.id, options);
      }
    }
  }, [detachedDesktopOptions, detachedOptions, terminalTabs]);
  const detachTerminal = useCallback((id: string) => {
    const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
    const terminal = terminalInstancesRef.current.get(id)?.terminal;
    if (!tab || !terminal || !detachedWindowsRef.current) return;
    const wasDetached = Boolean(tab.detached);
    detachedWindowsRef.current.open(id, tab.label);
    if (wasDetached) return;
    const nextAttached = terminalTabsRef.current.find((item) => item.id !== id && !isDetachedTab(item))?.id ?? "";
    setTerminalTabs((tabs) => tabs.map((item) => item.id === id && !item.detached ? { ...item, detached: { cols: terminal.cols, rows: terminal.rows } } : item));
    if (!broadcastTargetsRef.current?.includes(id)) {
      changeLayouts((current) => removeTab(current, id, nextAttached));
      if (activeTerminalIdRef.current === id) {
        activeTerminalIdRef.current = nextAttached;
        setActiveTerminalId(nextAttached);
        if (nextAttached) window.requestAnimationFrame(() => requestTerminalFocus(nextAttached));
      }
    }
  }, [changeLayouts, requestTerminalFocus]);
  const desktopSessionIdOf = useCallback((terminal: WorkspaceTerminal | undefined) => (
    terminal ? (terminal.detachedDesktop?.sessionId ?? nativeTerminalIdsRef.current.get(terminal.id) ?? terminal.remoteSessionId) : null
  ), []);
  const canDetachDesktop = useCallback((terminal: WorkspaceTerminal | undefined) => (
    Boolean(terminal?.reopen?.kind === "desktop" && desktopSessionIdOf(terminal) && (terminal.status === "connected" || terminal.detachedDesktop))
  ), [desktopSessionIdOf]);
  const detachDesktop = useCallback((id: string) => {
    const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
    if (!tab || tab.reopen?.kind !== "desktop" || !detachedDesktopWindowsRef.current) return;
    const sessionId = desktopSessionIdOf(tab);
    if (!sessionId) return;
    const options = detachedDesktopOptions(tab);
    if (!options) return;
    if (tab.detachedDesktop) {
      detachedDesktopWindowsRef.current.open(id, sessionId, options);
      return;
    }
    const nextAttached = terminalTabsRef.current.find((item) => item.id !== id && !isDetachedTab(item))?.id ?? "";
    getDesktopKeepAliveRef(id).current = true;
    desktopAttachSessionIdsRef.current.delete(id);
    detachedDesktopWindowsRef.current.open(id, sessionId, options);
    setTerminalTabs((tabs) => tabs.map((item) => item.id === id && !item.detachedDesktop ? { ...item, detachedDesktop: { sessionId } } : item));
    changeLayouts((current) => removeTab(current, id, nextAttached));
    if (activeTerminalIdRef.current === id) {
      activeTerminalIdRef.current = nextAttached;
      setActiveTerminalId(nextAttached);
      if (nextAttached) window.requestAnimationFrame(() => requestTerminalFocus(nextAttached));
    }
  }, [changeLayouts, desktopSessionIdOf, detachedDesktopOptions, getDesktopKeepAliveRef, requestTerminalFocus]);
  const focusDetachedWindow = useCallback((id: string) => {
    const tab = terminalTabsRef.current.find((item) => item.id === id);
    if (!tab) return;
    if (tab.detachedDesktop) detachDesktop(id);
    else if (tab.detached) detachTerminal(id);
  }, [detachDesktop, detachTerminal]);
  useEffect(() => { focusDetachedRef.current = focusDetachedWindow; }, [focusDetachedWindow]);
  const attachDetachedWindow = useCallback((id: string) => {
    const tab = terminalTabsRef.current.find((item) => item.id === id);
    if (!tab) return;
    if (tab.detachedDesktop) detachedDesktopWindowsRef.current?.close(id);
    else if (tab.detached) detachedWindowsRef.current?.close(id);
  }, []);

  useEffect(() => { document.querySelector(".terminal-tab.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [selectedTerminalId]);

  const toggleDetached = (id: string) => {
    const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
    if (!tab) return;
    if (tab.reopen?.kind === "desktop") {
      if (tab.detachedDesktop) detachedDesktopWindowsRef.current?.close(id);
      else detachDesktop(id);
      return;
    }
    if (tab.detached) detachedWindowsRef.current?.close(id);
    else detachTerminal(id);
  };

  useEffect(() => {
    remoteFileOpenRequestRef.current += 1;
  }, [remoteSessionId]);

  useEffect(() => {
    if (!activeTerminalId && activeTerminal) setActiveTerminalId(activeTerminal.id);
    if (activeTerminal && terminalLayout.kind === "pane" && !terminalLayout.terminalId) {
      changeLayouts((current) => showTab(current, activeTerminal.id));
    }
  }, [activeTerminal, activeTerminalId, changeLayouts, terminalLayout]);

  const forgetTerminal = useCallback((workspaceId: string) => {
    nativeTerminalIdsRef.current.delete(workspaceId);
    terminalAuditStateRef.current.delete(workspaceId);
    terminalGenerationsRef.current.delete(workspaceId);
    terminalConnectedAtRef.current.delete(workspaceId);
    setBroadcastTargetIds((current) => current.filter((id) => id !== workspaceId));
    if (broadcastTargetsRef.current?.includes(workspaceId)) stopBroadcast();
  }, [stopBroadcast]);

  const addTerminalTab = useCallback((terminal: WorkspaceTerminal, replaces?: string) => {
    if (replaces) {
      if (terminalTabsRef.current.some(({ id }) => id === replaces)) {
        const replace = (tabs: WorkspaceTerminal[]) => tabs.map((tab) => tab.id === replaces ? connectedAgain(tab, terminal) : tab);
        terminalAuditStateRef.current.delete(replaces);
        terminalConnectedAtRef.current.delete(replaces);
        terminalTabsRef.current = replace(terminalTabsRef.current);
        // Nothing else changes: the user can be busy in another tab by now.
        setTerminalTabs(replace);
      } else if (terminal.remoteSessionId) {
        // The user closed the tab while it connected again.
        void invoke(`${nativeTerminal(terminal.remoteProtocol)}_close`, { terminalId: terminal.remoteSessionId }).catch(() => undefined);
      }
      return;
    }
    const savedId = terminal.savedId ?? terminal.profileId;
    const dropped = droppedTab(terminalTabsRef.current, savedId, activeTerminalIdRef.current);
    if (!dropped) {
      terminalTabsRef.current = [...terminalTabsRef.current, terminal];
      setTerminalTabs((current) => [...current, terminal]);
      showTerminalTab(terminal.id);
      return;
    }
    forgetTerminal(dropped.id);
    const next = { ...terminal, pinned: dropped.pinned, color: dropped.color, ...(dropped.pinnedLabel ? { label: dropped.label, pinnedLabel: true } : {}) };
    const replace = (tabs: WorkspaceTerminal[]) => tabs.map((tab) => tab.id === dropped.id ? next : tab);
    terminalTabsRef.current = replace(terminalTabsRef.current);
    setTerminalTabs(replace);
    // In a split it keeps its place next to the others.
    changeLayouts((current) => replaceTab(current, dropped.id, terminal.id));
    if (activeTerminalIdRef.current !== dropped.id && savedId && connectingInPlaceRef.current.has(savedId)) return;
    stopBroadcast();
    showTerminalTab(terminal.id);
  }, [changeLayouts, forgetTerminal, showTerminalTab, stopBroadcast]);

  const startNewTerminal = useCallback((target: LocalTerminalTarget = { type: "default" }, label?: string, savedId?: string, replaces?: string) => {
    const terminal = createWorkspaceTerminal({
      label: label ?? (target.type === "wsl" ? `WSL · ${target.distribution}` : localShellLabel(target) ?? t("local shell")),
      localTarget: target,
      savedId,
    });
    setConnectionError(null);
    setSessionNotice(null);
    addTerminalTab(terminal, replaces);
  }, [addTerminalTab]);

  const startExplicitShell = useCallback((shell: LocalShellChoice) => {
    startNewTerminal({ type: "default", shell });
  }, [startNewTerminal]);

  const openWslTerminalPicker = useCallback(() => {
    setPaletteOpen(false);
    setWslTerminalOpen(true);
  }, []);

  const startWslTerminal = useCallback((distribution: string) => {
    startNewTerminal({ type: "wsl", distribution });
    setWslTerminalOpen(false);
  }, [startNewTerminal]);

  const openSftpView = useCallback(() => {
    if (remoteSessionId && (remoteProtocol === "ssh" || remoteProtocol === "ftp")) {
      setActiveView("files");
      return;
    }
    setConnectionError(t("Open an SSH session before opening SFTP."));
    setQuickConnect({});
  }, [remoteProtocol, remoteSessionId]);

  const startMacroRecording = useCallback(() => {
    if (!selectedTerminalId || !activeTerminal || !hasTerminal(remoteProtocol)) return;
    if (macroRunRef.current) {
      setConnectionError(t("Stop the running macro before recording terminal input."));
      return;
    }
    if (!nativeTerminalIdsRef.current.has(selectedTerminalId)) {
      setConnectionError(t("The selected terminal is not ready for recording yet."));
      return;
    }
    const next = { terminalId: selectedTerminalId, terminalLabel: activeTerminal.label, actions: [], textBytes: 0 };
    macroRecordingRef.current = next;
    setMacroRecording(next);
    setRecordedMacroDraft(null);
    setConnectionError(null);
    setSessionNotice(t("Recording input from “{label}”. Stop recording to review it as a macro.", { label: activeTerminal.label }));
  }, [activeTerminal, remoteProtocol, selectedTerminalId]);

  const stopMacroRecording = useCallback(() => {
    const recording = macroRecordingRef.current;
    if (!recording) return;
    macroRecordingRef.current = null;
    setMacroRecording(null);
    const draft = createRecordedMacroDraft(recording, crypto.randomUUID());
    if (!draft) {
      setSessionNotice(t("Macro recording stopped without captured input."));
      return;
    }
    setRecordedMacroDraft(draft);
    setMacrosOpen(true);
    setSessionNotice(tn(recording.actions.length, "Captured {n} bounded macro action. Review before saving.", "Captured {n} bounded macro actions. Review before saving."));
  }, []);

  const recordAudit = useCallback((kind: AuditEventKind, protocol: string | null | undefined, sessionId?: string | null) => {
    const normalizedProtocol = auditProtocol(protocol);
    if (!IS_TAURI || !normalizedProtocol) return;
    void invoke<AuditEvent>("audit_record", {
      payload: { kind, protocol: normalizedProtocol, sessionId: sessionId ?? null },
    })
      .then((event) => setAuditEvents((current) => [...current, event].slice(-1000)))
      .catch(() => undefined);
  }, []);

  const handleTerminalStatus = useCallback((workspaceId: string, status: TerminalStatus) => {
    setTerminalTabs((current) => current.map((terminal) => terminal.id === workspaceId ? { ...terminal, status } : terminal));
    const terminal = terminalTabsRef.current.find((item) => item.id === workspaceId);
    const protocol = auditProtocol(terminal?.remoteProtocol);
    const previous = terminalAuditStateRef.current.get(workspaceId);
    terminalAuditStateRef.current.set(workspaceId, status);
    if (status !== "connected" && broadcastTargetsRef.current?.includes(workspaceId)) {
      stopBroadcast(t("Broadcast stopped because “{label}” lost its connection. Select ready terminals to start again.", { label: terminal?.label ?? t("a target") }));
    }
    // SSH reconnects can keep the same native ID. Invalidate old approvals.
    if (previous !== status) terminalGenerationsRef.current.set(workspaceId, (terminalGenerationsRef.current.get(workspaceId) ?? 0) + 1);
    if (previous !== status && status === "connected") {
      terminalConnectedAtRef.current.set(workspaceId, Date.now());
      requestTerminalFocus(workspaceId);
    }
    if (terminal && (status === "closed" || status === "error") && previous !== "closed" && previous !== "error") {
      // A shell that dies at once has an error worth reading, so its tab stays open.
      const ranFor = Date.now() - (terminalConnectedAtRef.current.get(workspaceId) ?? Date.now());
      if (status === "closed" && !terminal.remoteProtocol && ranFor > 1000) closeTerminalRef.current(workspaceId);
      else {
        terminalInstancesRef.current.get(workspaceId)?.terminal.writeln(`\r\n\x1b[2m${terminal.remoteProtocol === "serial" ? t("Session ended. Press R to reconnect.") : t("Session ended. Press R to reconnect, or Enter to close this tab.")}\x1b[0m`);
        if (status === "error" || terminal.remoteProtocol === "telnet") enterWaitsRef.current = performance.now() + 1000;
        requestTerminalFocus(workspaceId);
      }
    }
    if (!protocol || previous === status) return;
    if (status === "connected") recordAudit("connectionSucceeded", protocol);
    if (status === "error") recordAudit("connectionFailed", protocol);
    if (status === "closed") recordAudit("disconnected", protocol);
  }, [recordAudit, requestTerminalFocus, stopBroadcast]);

  const handleTerminalTitle = useCallback((workspaceId: string, title: string) => {
    const safeTitle = sanitizeTerminalTitle(title);
    if (!safeTitle) return;
    setTerminalTabs((current) => current.map((terminal) => terminal.id === workspaceId && !terminal.pinnedLabel ? { ...terminal, label: safeTitle } : terminal));
  }, []);

  const renameTerminal = useCallback(async (workspaceId: string) => {
    const current = terminalTabsRef.current.find((terminal) => terminal.id === workspaceId);
    if (!current) return;
    const next = await promptText(t("Tab name (leave empty to follow the shell title)"), current.label);
    // The dialog took focus; give it back to the shell the user was typing in.
    requestTerminalFocus(selectedTerminalIdRef.current);
    if (next === null) return;
    const safeLabel = sanitizeTerminalTitle(next);
    setTerminalTabs((tabs) => tabs.map((terminal) => terminal.id === workspaceId ? { ...terminal, label: safeLabel || terminal.label, pinnedLabel: Boolean(safeLabel) } : terminal));
  }, [requestTerminalFocus]);

  const moveTerminal = useCallback((workspaceId: string, direction: 1 | -1) => {
    setTerminalTabs((tabs) => {
      const index = tabs.findIndex((terminal) => terminal.id === workspaceId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= tabs.length || Boolean(tabs[index].pinned) !== Boolean(tabs[target].pinned)) return tabs;
      const next = [...tabs];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }, []);

  const handleTerminalBell = useCallback((workspaceId: string) => {
    const now = Date.now();
    const previous = terminalBellAtRef.current.get(workspaceId) ?? 0;
    if (now - previous < 1000) return;
    terminalBellAtRef.current.set(workspaceId, now);
    const terminal = terminalTabsRef.current.find((item) => item.id === workspaceId);
    setSessionNotice(t("Terminal bell · {label}", { label: terminal?.label ?? t("terminal") }));
  }, []);

  const handleNativeTerminalId = useCallback((workspaceId: string, terminalId: string | null) => {
    if (nativeTerminalIdsRef.current.get(workspaceId) !== (terminalId ?? undefined)) terminalGenerationsRef.current.set(workspaceId, (terminalGenerationsRef.current.get(workspaceId) ?? 0) + 1);
    if (terminalId) nativeTerminalIdsRef.current.set(workspaceId, terminalId);
    else nativeTerminalIdsRef.current.delete(workspaceId);
  }, []);

  const sendBreak = useCallback((id: string) => {
    const terminal = terminalTabsRef.current.find((tab) => tab.id === id);
    if (terminal?.remoteProtocol !== "serial" || terminal.status !== "connected") return setSessionNotice(t("BREAK needs a connected serial tab."));
    void invoke("serial_break", { terminalId: terminal.remoteSessionId }).then(() => setSessionNotice(t("BREAK sent to {remoteHost}.", { remoteHost: terminal.remoteHost })), (error) => setConnectionError(String(error)));
    requestTerminalFocus(id);
  }, [requestTerminalFocus]);

  const handleTerminalReady = useCallback((workspaceId: string, terminal: Terminal) => {
    terminalInstancesRef.current.set(workspaceId, { terminal });
    addRemoteCopy(terminal, () => IS_TAURI && !!settingsRef.current.terminal.remoteCopy, (text) => invoke("clipboard_write_text", { text }), (reason) => {
      setSessionNotice(t("A program in “{label}” tried to copy text. Nothing was copied. {reason}", { label: terminalTabsRef.current.find(({ id }) => id === workspaceId)?.label ?? t("a terminal"), reason }));
    });
  }, []);

  const handleTerminalDisposed = useCallback((workspaceId: string) => {
    terminalGenerationsRef.current.set(workspaceId, (terminalGenerationsRef.current.get(workspaceId) ?? 0) + 1);
    terminalInstancesRef.current.delete(workspaceId);
    terminalBellAtRef.current.delete(workspaceId);
  }, []);

  const writeTerminalInput = useCallback((workspaceId: string, terminalId: string, data: string, beforeSend?: () => void, broadcast?: readonly string[]) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === workspaceId);
    if (!terminal) return Promise.reject(new Error(t("The terminal is gone.")));
    if (terminalAuditStateRef.current.get(workspaceId) !== "connected") return Promise.reject(new Error("terminal is not ready; input was not sent"));
    if (!hasTerminal(terminal.remoteProtocol)) {
      return Promise.reject(new Error(t("This kind of session takes no text.")));
    }
    const command = `${nativeTerminal(terminal.remoteProtocol)}_write`;
    const lifecycle = pinMacroTargets([workspaceId], nativeTerminalIdsRef.current, terminalGenerationsRef.current);
    const scope = !beforeSend && lifecycle ? { workspaceId, generation: lifecycle[0].generation, broadcast } : undefined;
    const write = terminalInputQueueRef.current.enqueue(terminalId, data, (queuedData) => {
      beforeSend?.();
      if (terminalAuditStateRef.current.get(workspaceId) !== "connected" || !lifecycle || lifecycle[0].nativeId !== terminalId || !macroTargetsStillBound(lifecycle, nativeTerminalIdsRef.current, terminalGenerationsRef.current)) {
        return Promise.reject(new Error("terminal changed or closed; queued input was not sent"));
      }
      return invoke(command, { terminalId, data: queuedData });
    }, broadcast ? () => broadcastTargetsRef.current === broadcast && !broadcastPausedRef.current : undefined, scope);
    return broadcast ? write.catch((error) => {
      pauseBroadcast(broadcast);
      throw error;
    }) : write;
  }, [pauseBroadcast]);

  const recordTerminalInput = useCallback((workspaceId: string, data: string) => {
    const terminal = terminalInstancesRef.current.get(workspaceId)?.terminal;
    const tab = terminalTabsRef.current.find(({ id }) => id === workspaceId);
    if (terminal && tab) followTyping(terminal, data, connectionName(tab));
    const recording = macroRecordingRef.current;
    if (!recording || recording.terminalId !== workspaceId) return;
    const next = appendMacroRecordingInput(recording, data);
    if (!next) {
      macroRecordingRef.current = null;
      setMacroRecording(null);
      const draft = createRecordedMacroDraft(recording, crypto.randomUUID());
      if (draft) {
        setRecordedMacroDraft(draft);
        setMacrosOpen(true);
        setConnectionError(t("Macro recording stopped at its safe 64-action/64 KiB limit. Captured actions are open for review; input that exceeded the limit was not captured."));
      } else {
        setConnectionError(t("Macro recording stopped at its safe 64-action/64 KiB limit before any action was captured. The input that exceeded the limit was not captured."));
      }
      return;
    }
    if (next === recording) return;
    macroRecordingRef.current = next;
    setMacroRecording(next);
  }, []);

  const handleTerminalInput = useCallback((workspaceId: string, terminalId: string, data: string, fromUser: boolean | undefined, alone = false) => {
    const tab = terminalTabsRef.current.find(({ id }) => id === workspaceId);
    const end = tab && endOf({ ...tab, status: terminalAuditStateRef.current.get(workspaceId) ?? tab.status });
    if (end) {
      if (end.busy) return;
      if (data === "r" || data === "R") void reconnectTerminalRef.current(workspaceId);
      // Enter is what people press to wake up a device, so it never closes a serial tab.
      else if (data === "\r" && tab.remoteProtocol !== "serial" && performance.now() > enterWaitsRef.current) closeTerminalRef.current(workspaceId);
      return;
    }
    if (!terminalId) return;
    if (fromUser) noteTyping(terminalInstancesRef.current.get(workspaceId)?.terminal, data);
    if (fromUser === undefined && broadcastTargetsRef.current) {
      setConnectionError(t("Broadcast cannot identify keyboard input. Stop broadcast to continue typing in one terminal."));
      return;
    }
    // A terminal in its own window never types into the others, and neither does a pane that was left out.
    const broadcast = fromUser && !alone && broadcastTargetsRef.current?.includes(workspaceId) ? broadcastTargetsRef.current : null;
    if (broadcast && broadcastPausedRef.current) return;
    const selectedTargets = broadcast ?? [workspaceId];
    const targetIds = [...new Set(selectedTargets)];
    if (targetIds.length === 0) {
      setConnectionError(t("Broadcast is active but no target terminal is selected. Input was not sent."));
      return;
    }
    const targets = targetIds.map((targetId) => ({
      workspaceId: targetId,
      nativeId: targetId === workspaceId ? terminalId : nativeTerminalIdsRef.current.get(targetId),
    }));
    const unavailable = targets.filter((target) => !target.nativeId || terminalAuditStateRef.current.get(target.workspaceId) !== "connected");
    if (unavailable.length > 0) {
      if (broadcast) pauseBroadcast(broadcast);
      setConnectionError(tn(unavailable.length, "Input was not sent: {n} selected terminal is not ready.", "Input was not sent: {n} selected terminals are not ready."));
      return;
    }
    if (fromUser) recordTerminalInput(workspaceId, data);
    void settleTerminalWrites(targets.map((target) => writeTerminalInput(target.workspaceId, target.nativeId!, data, undefined, broadcast ?? undefined)))
      .catch((error) => {
        if (broadcast && broadcastTargetsRef.current !== broadcast) return;
        if (broadcast) pauseBroadcast(broadcast);
        const detail = error instanceof Error ? error.message : String(error);
        setConnectionError(broadcast ? t("Some selected terminals may have received part of the input. {detail}", { detail }) : t("Terminal input failed. {detail}", { detail }));
      });
  }, [pauseBroadcast, recordTerminalInput, writeTerminalInput]);

  const handleTerminalPaste = useCallback(async (workspaceId: string, nativeId: string | null, input: TerminalPasteSource, confirmationEnabled: boolean, alone = false) => {
    const labels = (ids: string[]) => ids.map((id) => [terminalTabsRef.current.find((terminal) => terminal.id === id)?.label ?? "terminal", guardOf(id)?.label].filter(Boolean).join(" · "));
    // The separate window asked already.
    const approve = async (data: string, ids: string[]) => shouldConfirmTerminalPaste(data, confirmationEnabled) || (!alone && ids.some(guardOf)) ? reviewPaste(data, labels(ids)) : data;
    if (!IS_TAURI) return typeof input !== "string" || await approve(input, [workspaceId]) !== input;
    const allTargets = broadcastTargetsRef.current;
    const broadcast = !alone && allTargets?.includes(workspaceId) ? allTargets : null;
    if (broadcast && broadcastPausedRef.current) return true;
    const targetIds = [...new Set(broadcast ?? [workspaceId])];
    const source = terminalInstancesRef.current.get(workspaceId)?.terminal;
    const terminals = new Map(targetIds.map((id) => [id, terminalInstancesRef.current.get(id)?.terminal]));
    const lifecycle = pinMacroTargets([workspaceId, ...targetIds], nativeTerminalIdsRef.current, terminalGenerationsRef.current);
    const currentTargets = () => {
      if (!lifecycle || !macroTargetsStillBound(lifecycle, nativeTerminalIdsRef.current, terminalGenerationsRef.current) || lifecycle.some(({ workspaceId: id }) => terminalAuditStateRef.current.get(id) !== "connected")) return null;
      if (!nativeId || !source || (!alone && (allTargets !== broadcastTargetsRef.current || (broadcast && broadcastPausedRef.current))) || nativeTerminalIdsRef.current.get(workspaceId) !== nativeId || terminalInstancesRef.current.get(workspaceId)?.terminal !== source) return null;
      const bindings = new Map<string, string>();
      for (const id of targetIds) {
        const target = nativeTerminalIdsRef.current.get(id);
        if (!target || !terminals.get(id) || terminals.get(id) !== terminalInstancesRef.current.get(id)?.terminal) return null;
        bindings.set(id, target);
      }
      return bindings;
    };
    let data: string | undefined;
    let dispatchStarted = false;
    try {
      const targets = await approveTerminalPaste(currentTargets, async () => {
        data = typeof input === "string" ? input : await input();
        if (!data || !currentTargets()) return false;
        const approved = await approve(data, targetIds);
        data = approved ?? data;
        return approved !== null;
      });
      if (data === "") return true;
      if (!targets || data === undefined) {
        setSessionNotice(t("Paste cancelled or its selected terminals changed. No input was sent."));
        return true;
      }
      setSessionNotice(null);
      setConnectionError(null);
      recordTerminalInput(workspaceId, prepareTerminalPaste(data, source!.modes.bracketedPasteMode && source!.options.ignoreBracketedPasteMode !== true));
      const approvedText = data;
      dispatchStarted = true;
      await settleTerminalWrites([...targets].map(([id, target]) => {
        const terminal = terminals.get(id)!;
        return writeTerminalInput(id, target, prepareTerminalPaste(approvedText, terminal.modes.bracketedPasteMode && terminal.options.ignoreBracketedPasteMode !== true), () => {
          const current = currentTargets();
          if (current?.size !== targets.size || [...targets].some(([workspace, native]) => current.get(workspace) !== native)) {
            throw new Error("paste targets changed; queued input was not sent");
          }
        }, broadcast ?? undefined);
      }));
    } catch (error) {
      if (broadcast && dispatchStarted) pauseBroadcast(broadcast);
      setConnectionError(t("Terminal paste failed: {error}{what}", { error: String(error), what: dispatchStarted ? t(" Some selected terminals may have received it. Check before retrying.") : "" }));
    }
    return true;
  }, [guardOf, pauseBroadcast, recordTerminalInput, writeTerminalInput]);

  const handleDetachedMessage = (id: string, message: DetachedMessage) => {
    const nativeId = nativeTerminalIdsRef.current.get(id) ?? null;
    if (message.kind === "input") handleTerminalInput(id, nativeId ?? "", message.data, true, true);
    // The separate window already asked about several lines.
    if (message.kind === "paste") void handleTerminalPaste(id, nativeId, message.text, false, true);
    if (message.kind === "zoom") adjustTerminalFontSize(message.action);
    if (message.kind === "reconnect") void reconnectTerminalRef.current(id);
    if (message.kind === "resize") {
      const { cols, rows } = message;
      setTerminalTabs((tabs) => tabs.some((terminal) => terminal.id === id && terminal.detached && (terminal.detached.cols !== cols || terminal.detached.rows !== rows))
        ? tabs.map((terminal) => terminal.id === id ? { ...terminal, detached: { cols, rows } } : terminal)
        : tabs);
    }
  };
  useEffect(() => { detachedActionsRef.current = { detachedOptions, onMessage: handleDetachedMessage }; });

  const selectedTerminal = useCallback(() => terminalInstancesRef.current.get(selectedTerminalIdRef.current)?.terminal, []);
  const closeTerminalSearch = useCallback(() => {
    setTerminalSearchOpen(false);
    requestTerminalFocus(selectedTerminalIdRef.current);
  }, [requestTerminalFocus]);

  const copyTerminalSelection = useCallback(async () => {
    const selection = terminalInstancesRef.current.get(selectedTerminalIdRef.current)?.terminal.getSelection() ?? "";
    if (!selection) {
      setConnectionError(t("Select terminal text before copying."));
      return;
    }
    try {
      await copyText(selection);
      setSessionNotice(t("Terminal selection copied."));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Terminal selection could not be copied: {error}", { error: String(error) }));
    }
  }, []);

  const copyLastOutput = async (terminal: Terminal) => {
    const output = promptMarks(terminal)?.lastOutput();
    if (output == null) return setSessionNotice(NO_PROMPT_MARKS);
    if (output) await copyText(output).catch(() => promptText(t("Copy the output of the last command"), output, { multiline: true, readOnly: true }));
    const lines = output.split("\n").length;
    setSessionNotice(output ? tn(lines, "Copied the output of the last command: {n} line.", "Copied the output of the last command: {n} lines.") : t("The last command printed nothing."));
  };
  const jumpToPrompt = (direction: -1 | 1) => {
    if (!promptMarks(terminalInstancesRef.current.get(selectedTerminalId)?.terminal)?.jump(direction)) setSessionNotice(NO_PROMPT_MARKS);
  };

  const saveTerminalOutput = useCallback(async (id = selectedTerminalIdRef.current, format: "txt" | "html" = "txt") => {
    const terminal = terminalInstancesRef.current.get(id)?.terminal;
    if (!terminal || !IS_TAURI) {
      setConnectionError(t("Open a text terminal in the desktop app to save its output."));
      return;
    }
    try {
      const text = format === "html" ? terminalBufferHtml(terminal) : terminalBufferText(terminal.buffer.active);
      if (!text) {
        setSessionNotice(t("This terminal has no text to save."));
        return;
      }
      const label = terminalTabsRef.current.find((item) => item.id === id)?.label || t("Terminal");
      if (await invoke<boolean>("local_export_text", { suggestedName: `${label}.${format}`, text })) {
        setConnectionError(null);
        setSessionNotice(t("Terminal output saved to a local file."));
      }
    } catch (error) {
      setConnectionError(t("Could not save terminal output. {error}", { error: String(error) }));
    }
  }, []);

  const { logs: sessionLogs, start: startLog, stop: stopSessionLog, openFolder: openLogFolder } = useSessionLogs(setConnectionError);
  const startSessionLog = useCallback(async (id: string, terminalId: string, size: DetachedSize, enabled?: boolean) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === id);
    if (terminal) await startLog(terminal, savedSessionsRef.current.find((session) => session.id === (terminal.savedId ?? terminal.profileId)), terminalId, size, enabled);
  }, [startLog]);
  const terminalOutputItems = (id: string): MenuItem[] => {
    const terminal = terminalInstancesRef.current.get(id)?.terminal;
    const nativeId = nativeTerminalIdsRef.current.get(id);
    const logging = nativeId !== undefined && sessionLogs.get(nativeId)?.open === true;
    const tab = terminalTabs.find((item) => item.id === id);
    const colored = tab !== undefined && behaviorOf(tab).highlighting.set !== "off";
    return [
      ...(tab?.remoteProtocol === "serial" ? [{ label: t("Send BREAK"), separated: true, disabled: tab.status !== "connected", onSelect: () => sendBreak(id) }] : []),
      { label: t("Color words in the output"), checked: colored, separated: true, disabled: !terminal, onSelect: () => {
        // Turning it on brings back the usual set, or the generic one if there is none.
        const usual = tab && behaviorOf({ ...tab, highlight: undefined }).highlighting.set;
        const highlight = colored ? "off" : usual && usual !== "off" ? undefined : "generic";
        setTerminalTabs((tabs) => tabs.map((item) => item.id === id ? { ...item, highlight } : item));
      } },
      { label: t("Log this session to a file"), checked: logging, disabled: !terminal || !nativeId, onSelect: () => {
        if (!terminal || !nativeId) return;
        if (logging) stopSessionLog(nativeId);
        else void startSessionLog(id, nativeId, terminal, true);
      } },
      { label: t("Copy last command output"), disabled: !terminal, onSelect: () => void copyLastOutput(terminal!) },
      { label: t("Save terminal output…"), disabled: !terminal, onSelect: () => void saveTerminalOutput(id) },
      { label: t("Save output as HTML…"), disabled: !terminal, onSelect: () => void saveTerminalOutput(id, "html") },
      ...transferItems(nativeId),
    ];
  };

  const clearTerminalScrollback = useCallback(() => {
    const instance = terminalInstancesRef.current.get(selectedTerminalIdRef.current);
    if (!instance) return;
    instance.terminal.clearSelection();
    instance.terminal.clear();
    // Only new output tells the search and the colors that the text changed.
    instance.terminal.write("");
    setSessionNotice(t("Cleared the active terminal scrollback. The process remains connected."));
  }, []);

  const rememberClosed = useCallback((terminal: WorkspaceTerminal | undefined) => {
    const spec = terminal && reopenOf(terminal);
    if (spec) setClosedTabs((current) => pushClosed(current, spec));
  }, []);

  const dropTerminals = useCallback((ids: string[]) => {
    const tabs = terminalTabsRef.current;
    const leaving = new Set(ids);
    const firstIndex = tabs.findIndex(({ id }) => leaving.has(id));
    if (firstIndex < 0) return;
    for (const tab of tabs) {
      if (!leaving.has(tab.id)) continue;
      if (tab.detachedDesktop) {
        detachedDesktopWindowsRef.current?.close(tab.id, false);
        void invoke("remote_desktop_stop", { sessionId: tab.detachedDesktop.sessionId }).catch(() => undefined);
        const tunnel = desktopTunnelsRef.current.get(tab.id);
        if (tunnel) desktopProxyRef.current.stopTunnel(tunnel.id);
      }
      desktopKeepAliveRefs.current.delete(tab.id);
      desktopAttachSessionIdsRef.current.delete(tab.id);
      desktopTunnelsRef.current.delete(tab.id);
      rememberClosed(tab);
      forgetTerminal(tab.id);
    }
    const remaining = tabs.filter(({ id }) => !leaving.has(id));
    terminalTabsRef.current = remaining;
    setTerminalTabs(remaining);
    const remainingAttached = remaining.filter((tab) => !isDetachedTab(tab));
    const neighbor = remainingAttached[Math.min(firstIndex, remainingAttached.length - 1)]?.id ?? "";
    changeLayouts((current) => ids.reduce((layouts, id) => removeTab(layouts, id, neighbor), current));
    let nextId = activeTerminalIdRef.current;
    if (leaving.has(nextId)) {
      const shown = layoutTerminalIds(tabLayoutsRef.current.shown);
      nextId = shown.includes(neighbor) ? neighbor : (shown.find((id) => remainingAttached.some((tab) => tab.id === id)) ?? "");
      activeTerminalIdRef.current = nextId;
      setActiveTerminalId(nextId);
    }
    // The next tab can have ended as well, and the same Enter must not close it too.
    enterWaitsRef.current = performance.now() + 1000;
    if (nextId) window.requestAnimationFrame(() => requestTerminalFocus(nextId));
  }, [changeLayouts, forgetTerminal, rememberClosed, requestTerminalFocus]);
  const closeTerminal = useCallback((workspaceId: string) => dropTerminals([workspaceId]), [dropTerminals]);
  closeTerminalRef.current = closeTerminal;

  /** Changes one part of the settings. The settings window never writes these. */
  const saveSettingsPart = useCallback(async (part: Partial<AppSettings>) => {
    const next = { ...settingsRef.current, ...part };
    const saved = IS_TAURI ? await settingsCommand("settings_save", { settings: next }) : next;
    settingsRef.current = saved;
    setSettings(saved);
  }, []);

  /** Connected sessions that must not end without a question. */
  const sessionsToAskAbout = useCallback((ids?: string[]) => {
    const live = terminalTabsRef.current.filter((tab) => (!ids || ids.includes(tab.id)) && tab.remoteProtocol && (tab.status === "connected" || tab.status === "reconnecting"));
    const guarded = live.map(({ id }) => guardOf(id)).find(Boolean);
    return guarded || !settingsRef.current.general.closeWithoutAsking ? { names: live.map(({ label }) => label), guarded: guarded?.label } : { names: [] };
  }, [guardOf]);
  const askBeforeClosing = useCallback(async (ids?: string[], quitting = false) => {
    const { names, guarded } = sessionsToAskAbout(ids);
    if (names.length === 0) return true;
    const answer = await askToClose(names, { guarded, quitting });
    if (answer?.always) await saveSettingsPart({ general: { ...settingsRef.current.general, closeWithoutAsking: true } }).catch((error) => setConnectionError(t("Settings could not be saved: {error}", { error: String(error) })));
    return answer !== null;
  }, [saveSettingsPart, sessionsToAskAbout]);
  /** What the user closes; `false` when they changed their mind. */
  const requestClose = useCallback(async (ids: string[]) => {
    const agreed = await askBeforeClosing(ids);
    if (agreed) dropTerminals(ids);
    else window.requestAnimationFrame(() => requestTerminalFocus(selectedTerminalIdRef.current));
    return agreed;
  }, [askBeforeClosing, dropTerminals, requestTerminalFocus]);

  const cycleTerminal = useCallback((direction: 1 | -1) => {
    if (attachedTabs.length < 2) return;
    const index = Math.max(0, attachedTabs.findIndex((terminal) => terminal.id === selectedTerminalId));
    const nextIndex = (index + direction + attachedTabs.length) % attachedTabs.length;
    const nextId = attachedTabs[nextIndex].id;
    showTerminalTab(nextId);
    window.requestAnimationFrame(() => requestTerminalFocus(nextId));
  }, [attachedTabs, requestTerminalFocus, selectedTerminalId, showTerminalTab]);

  const handleWorkspaceTabKeyDown = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const tabs = Array.from(event.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
    if (tabs.length < 2) return;
    const index = tabs.indexOf(event.currentTarget);
    let nextIndex: number;
    switch (event.key) {
      case "ArrowRight":
        nextIndex = (index + 1) % tabs.length;
        break;
      case "ArrowLeft":
        nextIndex = (index + tabs.length - 1) % tabs.length;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = tabs.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    tabs[nextIndex].focus();
    tabs[nextIndex].click();
  }, []);

  const focusPane = useCallback(() => {
    setActiveView("terminal");
    terminalInstancesRef.current.get(selectedTerminalIdRef.current)?.terminal.focus();
  }, []);

  /** Focuses a pane after the layout changed. Broadcast goes on while all its panes are still on screen. */
  const enterPane = useCallback((id: string) => {
    setActiveView("terminal");
    const shown = layoutTerminalIds(tabLayoutsRef.current.shown);
    if (broadcastTargetsRef.current && !broadcastTargetsRef.current.every((target) => shown.includes(target))) stopBroadcast();
    if (broadcastTargetsRef.current) setBroadcastFocusId(id);
    activeTerminalIdRef.current = id;
    setActiveTerminalId(id);
    window.requestAnimationFrame(() => requestTerminalFocus(id));
  }, [requestTerminalFocus, stopBroadcast]);
  const putBeside = useCallback((id: string, beside: string, direction: SplitAxis = "right", before = false) => {
    changeLayouts((current) => joinTab(showTab(current, beside), id, beside, direction, before));
    enterPane(id);
  }, [changeLayouts, enterPane]);
  const separatePane = useCallback((id: string) => {
    changeLayouts((current) => leaveSplit(current, id));
    enterPane(id);
  }, [changeLayouts, enterPane]);
  const dropTab = useCallback((id: string, drop: TabDrop) => {
    if (drop.kind === "pane") putBeside(id, drop.id, drop.direction, drop.before);
    else setTerminalTabs((tabs) => placeTab(tabs, id, drop.id, drop.after));
  }, [putBeside]);

  /** Every change makes a new list of targets, so input that is still waiting never reaches a new one. */
  const toggleBroadcastTarget = useCallback(async (id: string) => {
    const targets = broadcastTargetsRef.current;
    if (!targets || broadcastPausedRef.current) return;
    if (targets.includes(id)) {
      const rest = targets.filter((target) => target !== id);
      if (rest.length === 0) return stopBroadcast();
      return setBroadcast(rest);
    }
    const label = terminalTabsRef.current.find((terminal) => terminal.id === id)?.label;
    if (!await confirmGuarded(guardOf(id), t("“{label}” also gets everything you type in the marked panes.", { label }), t("Add")) || broadcastTargetsRef.current !== targets) return;
    const nativeId = nativeTerminalIdsRef.current.get(id);
    if (terminalAuditStateRef.current.get(id) !== "connected" || !nativeId || terminalInputQueueRef.current.hasPendingWrites(nativeId)) return setSessionNotice(t("“{label}” is not ready for broadcast yet.", { label }));
    setBroadcast([...targets, id]);
    requestTerminalFocus(id);
  }, [guardOf, requestTerminalFocus, setBroadcast, stopBroadcast]);

  const openSplit = useCallback((direction: Exclude<SplitDirection, "none">) => {
    const firstId = selectedTerminalId;
    if (!firstId) {
      startNewTerminal();
      return;
    }
    const { shown, parked } = tabLayoutsRef.current;
    const taken = new Set([shown, ...parked].flatMap(layoutTerminalIds));
    let second = terminalTabs.find((terminal) => terminal.id !== firstId && !taken.has(terminal.id));
    if (!second) {
      second = createWorkspaceTerminal();
      setTerminalTabs((current) => [...current, second!]);
    }
    putBeside(second.id, firstId, direction);
  }, [putBeside, selectedTerminalId, startNewTerminal, terminalTabs]);

  const beginSplitResize = useCallback((event: ReactMouseEvent<HTMLDivElement>, path: SplitPath, direction: Exclude<SplitDirection, "none">) => {
    const frame = event.currentTarget.parentElement;
    if (!frame) return;
    event.preventDefault();
    splitResizeRef.current = { direction, frame, path };
    document.body.style.cursor = direction === "right" ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";
  }, []);

  const adjustSplitRatio = useCallback((event: ReactKeyboardEvent<HTMLDivElement>, path: SplitPath, direction: Exclude<SplitDirection, "none">) => {
    const increase = direction === "right"
      ? event.key === "ArrowRight"
      : event.key === "ArrowDown";
    const decrease = direction === "right"
      ? event.key === "ArrowLeft"
      : event.key === "ArrowUp";
    if (!increase && !decrease) return;
    event.preventDefault();
    setTerminalLayout((current) => {
      const currentNode = path.reduce<TerminalLayoutNode | null>((node, part) => node?.kind === "split" ? node[part] : null, current);
      const ratio = currentNode?.kind === "split" ? currentNode.ratio : 50;
      return updateLayoutRatio(current, path, Math.max(20, Math.min(80, ratio + (increase ? 5 : -5))));
    });
  }, [setTerminalLayout]);

  const resetSplitRatio = useCallback((path: SplitPath) => {
    setTerminalLayout((current) => updateLayoutRatio(current, path, 50));
  }, [setTerminalLayout]);

  const refreshSavedSessions = useCallback(() => {
    if (!IS_TAURI) return;
    const request = ++sessionListRequestRef.current;
    void invoke<SessionListResponse>("session_list")
      .then(({ sessions, problem }) => {
        if (request !== sessionListRequestRef.current) return;
        sessionsLoadedRef.current = !problem;
        setSavedSessions(sessions);
        setSessionRows(sessions.map(toSessionListItem));
        setSessionListError(problem);
      })
      .catch((error) => {
        if (request === sessionListRequestRef.current) {
          setSessionListError({ message: t("Saved sessions could not be loaded: {error}", { error: String(error) }), canRestore: false });
        }
      });
  }, []);

  const refreshSettings = useCallback(() => {
    if (!IS_TAURI) return;
    void settingsCommand("settings_get")
      .then(setSettings)
      .catch((error) => setConnectionError(t("Settings could not be loaded: {error}", { error: String(error) })));
  }, []);

  const refreshPortableVaultStatus = useCallback(() => {
    if (!IS_TAURI) return;
    void invoke<PortableVaultStatus>("portable_vault_status")
      .then(setPortableVaultStatus)
      .catch((error) => setConnectionError(t("Encrypted vault status could not be loaded: {error}", { error: String(error) })));
  }, []);

  const refreshSnippets = useCallback(() => {
    if (!IS_TAURI) return;
    void invoke<SnippetRecord[]>("snippet_list")
      .then(setSnippets)
      .catch((error) => setConnectionError(t("Snippets could not be loaded: {error}", { error: String(error) })));
  }, []);

  const refreshMacros = useCallback(() => {
    if (!IS_TAURI) return;
    void invoke<MacroRecord[]>("macro_list")
      .then((records) => setMacros(records.map(normalizeMacroRecord)))
      .catch((error) => setConnectionError(t("Macros could not be loaded: {error}", { error: String(error) })));
  }, []);

  const refreshAudit = useCallback(() => {
    if (!IS_TAURI) return;
    void invoke<AuditEvent[]>("audit_list")
      .then(setAuditEvents)
      .catch((error) => setConnectionError(t("Audit history could not be loaded: {error}", { error: String(error) })));
  }, []);

  const clearAudit = useCallback(async () => {
    if (!IS_TAURI || !await confirmAction(t("Clear the local audit history? Terminal commands and secrets are not stored there."))) return;
    try {
      await invoke("audit_clear");
      setAuditEvents([]);
      setSessionNotice(t("Local audit history cleared."));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Audit history could not be cleared: {error}", { error: String(error) }));
    }
  }, []);

  const saveSnippet = useCallback(async (snippet: SnippetRecord) => {
    try {
      const saved = IS_TAURI ? await invoke<SnippetRecord>("snippet_save", { snippet }) : snippet;
      setSnippets((current) => current.some((item) => item.id === saved.id) ? current.map((item) => item.id === saved.id ? saved : item) : [...current, saved]);
      setSessionNotice(t("Saved snippet “{title}”. It is never executed automatically.", { title: saved.title }));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Snippet could not be saved: {error}", { error: String(error) }));
    }
  }, []);

  const deleteSnippet = useCallback(async (snippet: SnippetRecord) => {
    if (!await confirmAction(t("Delete snippet “{title}”?", { title: snippet.title }))) return;
    try {
      if (IS_TAURI) await invoke<boolean>("snippet_delete", { snippetId: snippet.id });
      setSnippets((current) => current.filter((item) => item.id !== snippet.id));
      setSessionNotice(t("Deleted snippet “{title}”.", { title: snippet.title }));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Snippet could not be deleted: {error}", { error: String(error) }));
    }
  }, []);

  const copySnippet = useCallback(async (command: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(command);
        setSessionNotice(t("Rendered snippet copied. Review it, then paste manually; MobaRust does not auto-send it."));
      } else {
        setSessionNotice(null);
        await promptText(t("Copy this rendered snippet and paste it manually"), command, { multiline: true, readOnly: true });
      }
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Snippet could not be copied: {error}", { error: String(error) }));
    }
  }, []);

  const saveMacro = useCallback(async (record: MacroRecord) => {
    try {
      const saved = normalizeMacroRecord(IS_TAURI ? await invoke<MacroRecord>("macro_save", { record }) : record);
      setMacros((current) => current.some((item) => item.id === saved.id) ? current.map((item) => item.id === saved.id ? saved : item) : [...current, saved]);
      setSessionNotice(t("Saved macro “{title}”. {what}", { title: saved.title, what: saved.approval === "eachAction" ? t("Each action requires approval.") : t("It requires an explicit run confirmation.") }));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Macro could not be saved: {error}", { error: String(error) }));
    }
  }, []);

  const deleteMacro = useCallback(async (record: MacroRecord) => {
    if (!await confirmAction(t("Delete macro “{title}”?", { title: record.title }))) return;
    try {
      if (IS_TAURI) await invoke<boolean>("macro_delete", { macroId: record.id });
      setMacros((current) => current.filter((item) => item.id !== record.id));
      setSessionNotice(t("Deleted macro “{title}”.", { title: record.title }));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Macro could not be deleted: {error}", { error: String(error) }));
    }
  }, []);

  const saveSettings = useCallback(async (next: AppSettings, appearance: TerminalPreferences) => {
    setSettingsError(null);
    try {
      const saved = IS_TAURI ? await settingsCommand("settings_save", { settings: next }) : next;
      setSettings(saved);
      setSettingsOpen(false);
      updateTerminalAppearance(appearance);
      setSessionNotice(t("Settings saved."));
      setConnectionError(null);
    } catch (error) {
      setSettingsError(t("Settings could not be saved: {error}", { error: String(error) }));
    }
  }, [updateTerminalAppearance]);

  const saveMonitoringServers = useCallback((monitoringServers: MonitoringServer[]) => saveSettingsPart({ monitoringServers }), [saveSettingsPart]);

  const saveLogins = useCallback(async (savedLogins: SavedLogin[], changed?: SavedLogin) => {
    await saveSettingsPart({ savedLogins });
    if (!changed) return;
    for (const update of withUsername(savedSessionsRef.current, changed)) await invoke("session_save", update);
    refreshSavedSessions();
  }, [refreshSavedSessions, saveSettingsPart]);
  const savedLogins = useMemo(() => ({ logins: settings.savedLogins ?? [], sessions: savedSessions, save: saveLogins }), [saveLogins, savedSessions, settings.savedLogins]);

  const toggleTheme = async () => {
    if (themeSaving) return;
    const next = { ...settingsRef.current, general: { ...settingsRef.current.general, theme: oppositeTheme(look) } };
    setThemeSaving(true);
    try {
      const saved = IS_TAURI ? await settingsCommand("settings_save", { settings: next }) : next;
      settingsRef.current = saved;
      setSettings(saved);
    } catch (error) {
      setConnectionError(t("Theme could not be saved: {error}", { error: String(error) }));
    } finally {
      setThemeSaving(false);
    }
  };

  const adjustTerminalFontSize = useCallback((action: "increase" | "decrease" | "reset") => {
    const current = settingsRef.current;
    const fontSize = terminalFontSizeAfterZoom(current.appearance.fontSize, action);
    if (fontSize === current.appearance.fontSize) return;
    const next = {
      ...current,
      appearance: { ...current.appearance, fontSize },
    };
    settingsRef.current = next;
    setSettings(next);
    if (zoomPersistTimerRef.current !== null) window.clearTimeout(zoomPersistTimerRef.current);
    zoomPersistTimerRef.current = window.setTimeout(() => {
      zoomPersistTimerRef.current = null;
      if (!IS_TAURI) return;
      void settingsCommand("settings_save", { settings: settingsRef.current })
        .then((saved) => {
          settingsRef.current = saved;
          setSettings(saved);
        })
        .catch((error) => setConnectionError(t("Terminal zoom could not be saved: {error}", { error: String(error) })));
    }, 250);
    setSessionNotice(t("Terminal font size: {fontSize}px.", { fontSize }));
  }, []);

  const adjustInterfaceSize = useCallback((action: "increase" | "decrease" | "reset") => {
    const current = settingsRef.current;
    const currentSize = current.appearance.interfaceSize ?? 100;
    const nextSize = interfaceSizeAfterZoom(currentSize, action);
    if (nextSize === currentSize) return;
    const next = {
      ...current,
      appearance: { ...current.appearance, interfaceSize: nextSize },
    };
    settingsRef.current = next;
    setSettings(next);
    if (zoomPersistTimerRef.current !== null) window.clearTimeout(zoomPersistTimerRef.current);
    zoomPersistTimerRef.current = window.setTimeout(() => {
      zoomPersistTimerRef.current = null;
      if (!IS_TAURI) return;
      void settingsCommand("settings_save", { settings: settingsRef.current })
        .then((saved) => {
          settingsRef.current = saved;
          setSettings(saved);
        })
        .catch((error) => setConnectionError(t("Settings could not be saved: {error}", { error: String(error) })));
    }, 250);
    setSessionNotice(`${t("Size of the interface")}: ${nextSize} %`);
  }, []);

  useEffect(() => () => {
    if (zoomPersistTimerRef.current !== null) window.clearTimeout(zoomPersistTimerRef.current);
  }, []);

  const resetSettings = useCallback(async () => {
    if (!await confirmAction(t("Reset MobaRust settings to their safe defaults?"))) return;
    setSettingsError(null);
    try {
      const reset = IS_TAURI ? await settingsCommand("settings_reset") : defaultSettings;
      setSettings(reset);
      updateTerminalAppearance({ ...terminalAppearanceFromPrefs(null, null), rightClickPaste: false, language: "en" });
      setSettingsOpen(false);
      setSessionNotice(t("Settings reset to defaults."));
      setConnectionError(null);
    } catch (error) {
      setSettingsError(t("Settings could not be reset: {error}", { error: String(error) }));
    }
  }, [updateTerminalAppearance]);

  const exportSettings = useCallback(async () => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const json = await invoke<string>("settings_export");
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        setSessionNotice(t("Secret-free settings copied. Credentials and session definitions are not included."));
      } else {
        setSessionNotice(null);
        await promptText(t("Copy this secret-free MobaRust settings export"), json, { multiline: true, readOnly: true });
      }
      setConnectionError(null);
    } catch (error) {
      setSettingsError(t("Settings export failed: {error}", { error: String(error) }));
    }
  }, []);

  const exportDiagnostics = useCallback(async () => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const report = await invoke<string>("diagnostic_export");
      downloadDiagnosticReport(report);
      setSessionNotice(t("Sanitized diagnostics downloaded. No sessions, hosts, commands, logs, paths, or credentials were included."));
      setConnectionError(null);
    } catch (error) {
      setSettingsError(t("Diagnostic export failed: {error}", { error: String(error) }));
    }
  }, []);

  const importSettings = useCallback(async () => {
    if (!IS_TAURI) return;
    const json = await promptText(t("Paste a secret-free MobaRust settings export JSON"), "", { multiline: true });
    if (!json?.trim()) return;
    setSettingsError(null);
    try {
      const imported = await settingsCommand("settings_import", { payload: { json } });
      setSettings(imported);
      setSettingsOpen(false);
      setSessionNotice(t("Settings imported after validation. Credentials and session definitions were untouched."));
      setConnectionError(null);
    } catch (error) {
      setSettingsError(t("Settings import failed: {error}", { error: String(error) }));
    }
  }, []);

  const createPortableVault = useCallback(async (passphrase: string) => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const status = await invoke<PortableVaultStatus>("portable_vault_create", { payload: { passphrase } });
      setPortableVaultStatus(status);
      setSessionNotice(t("Created and unlocked the encrypted vault. Lock it before leaving the computer unattended."));
      setConnectionError(null);
    } catch (error) {
      setSettingsError(t("Encrypted vault could not be created: {error}", { error: String(error) }));
    }
  }, []);

  const unlockPortableVault = useCallback(async (passphrase: string) => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const status = await invoke<PortableVaultStatus>("portable_vault_unlock", { payload: { passphrase } });
      setPortableVaultStatus(status);
      setSessionNotice(t("Encrypted vault unlocked in native memory. The passphrase was not returned to the interface."));
      setConnectionError(null);
    } catch (error) {
      setSettingsError(t("Encrypted vault could not be unlocked: {error}", { error: String(error) }));
    }
  }, []);

  const lockPortableVault = useCallback(async () => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const status = await invoke<PortableVaultStatus>("portable_vault_lock");
      setPortableVaultStatus(status);
      setSessionNotice(t("Encrypted vault locked and its native key material was released."));
      setConnectionError(null);
    } catch (error) {
      setSettingsError(t("Encrypted vault could not be locked: {error}", { error: String(error) }));
    }
  }, []);

  const saveCredential = useCallback(async (credentialId: string, secret: string) => {
    if (!IS_TAURI) {
      setConnectionError(t("Credential vault operations require the desktop runtime."));
      return;
    }
    try {
      const savedId = await invoke<string>("vault_put", {
        payload: { credentialId: credentialId.trim(), secret },
      });
      setCredentialsOpen(false);
      setSessionNotice(t("Saved credential reference “{savedId}”. The secret remains in the native vault.", { savedId }));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Credential could not be saved: {error}", { error: String(error) }));
    }
  }, []);

  const deleteCredential = useCallback(async (credentialId: string) => {
    if (!IS_TAURI) {
      setConnectionError(t("Credential vault operations require the desktop runtime."));
      return;
    }
    try {
      const deletedId = await invoke<string>("vault_delete", {
        payload: { credentialId: credentialId.trim() },
      });
      setCredentialsOpen(false);
      setSessionNotice(t("Deleted credential reference “{deletedId}”.", { deletedId }));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Credential could not be deleted: {error}", { error: String(error) }));
    }
  }, []);

  const savePortableCredential = useCallback(async (credentialId: string, secret: string) => {
    if (!IS_TAURI) {
      setConnectionError(t("Credential vault operations require the desktop runtime."));
      return;
    }
    try {
      const savedId = await invoke<string>("portable_vault_put", {
        payload: { credentialId: credentialId.trim(), secret },
      });
      setCredentialsOpen(false);
      setSessionNotice(t("Saved credential reference “{savedId}” in the encrypted vault.", { savedId }));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Credential could not be saved: {error}", { error: String(error) }));
    }
  }, []);

  const deletePortableCredential = useCallback(async (credentialId: string) => {
    if (!IS_TAURI) {
      setConnectionError(t("Credential vault operations require the desktop runtime."));
      return;
    }
    try {
      const deletedId = await invoke<string>("portable_vault_delete", {
        payload: { credentialId: credentialId.trim() },
      });
      setCredentialsOpen(false);
      setSessionNotice(t("Deleted credential reference “{deletedId}” from the encrypted vault.", { deletedId }));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Credential could not be deleted: {error}", { error: String(error) }));
    }
  }, []);

  const saveConnection = useCallback(async (target: ConnectionTarget, { name, folder }: SaveAs) => {
    const saved = await invoke<SavedSession>(SAVE_COMMANDS[target.kind], { payload: { name, request: target.request, ...target.kind === "desktop" && { desktop: target.options } } });
    if (folder) await invoke("session_edit_many", { edit: { ids: [saved.id], folder } });
    refreshSavedSessions();
    return saved.id;
  }, [refreshSavedSessions]);

  const saveTab = useCallback(async (id: string, target: ConnectionTarget, save: SaveAs) => {
    try {
      const savedId = await saveConnection(target, save);
      setTerminalTabs((tabs) => tabs.map((terminal) => terminal.id !== id ? terminal : {
        ...terminal,
        unsaved: undefined,
        ...(target.kind === "telnet" || target.kind === "serial" ? { profileId: savedId } : { savedId }),
        reopen: terminal.reopen?.kind === "ssh" ? { ...terminal.reopen, origin: { ...terminal.reopen.origin, savedId } }
          : terminal.reopen?.kind === "telnet" || terminal.reopen?.kind === "serial" ? { ...terminal.reopen, profileId: savedId }
          : terminal.reopen && { ...terminal.reopen, savedId },
      }));
      setSessionNotice(t("Saved {name}.", { name: save.name }));
    } catch (error) {
      setConnectionError(t("Connected, but the session could not be saved: {error}", { error: String(error) }));
    }
  }, [saveConnection]);

  const saveOpenTab = async (id: string) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === id);
    if (!terminal?.unsaved) return;
    const name = await promptText(t("Save this session as"), terminal.unsaved.kind === "ssh" ? `${terminal.unsaved.request.username}@${terminal.unsaved.request.host}` : terminal.label);
    requestTerminalFocus(selectedTerminalIdRef.current);
    if (name?.trim()) await saveTab(id, terminal.unsaved, { name: name.trim() });
  };

  // Resolves to null on success, or a failure used by direct and group opening.
  // shareFrom: native terminal id of an open SSH tab whose authenticated connection carries the new shell.
  const connectSsh = useCallback(async (request: SshConnectRequest, save?: SaveAs | null, label?: string, origin?: TerminalOrigin, shareFrom?: string, inStartupDirectory = false): Promise<SshConnectFailure | null> => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) {
      setConnectionError(t("SSH connections require the desktop runtime."));
      return { message: t("SSH connections require the desktop runtime.") };
    }
    try {
      request = structuredClone(request);
      const reopenRequest = structuredClone(request);
      const sshSettings = { ...settingsRef.current.ssh };
      const macroAtApproval = macroRunRef.current;
      const stillAllowed = () => !macroAtApproval || (!macroCancelRef.current && macroRunRef.current === macroAtApproval);
      if (!startupPreapproved(origin?.savedId, request.startupCommand) && !await confirmSessionStartup(request.startupCommand, `SSH ${request.username}@${request.host}:${request.port}`, stillAllowed)) return { message: t("Startup command was not approved.") };
      if (!stillAllowed()) return { message: t("Startup command was not approved.") };
      // An imported profile can name any program, so a saved one asks the first time.
      const program = shareFrom ? undefined : proxyProgram(request);
      if (program && origin?.savedId && !startupPreapproved(proxyApproval(origin.savedId), program)) {
        if (!await confirmSessionStartup(program, "", stillAllowed, t("Run this program on your computer to connect to {host}?", { host: request.host }), t("Review proxy command"))) return { message: t("The proxy command was not approved.") };
        preapproveStartup(proxyApproval(origin.savedId), program);
      }
      const overMosh = Boolean(request.ssh?.mosh) && !shareFrom;
      if (!overMosh && !await approveSignIn(origin?.savedId, request.signIn, request.host, stillAllowed)) return { message: t("The sign-in steps were not approved.") };
      const authEvents = new Channel<SshAuthEvent>();
      // Installed before IPC; this channel also owns this session's reconnect
      // prompts. A closed request cannot deliver answers to another attempt.
      authEvents.onmessage = createSshAuthHandler(setConnectionError);
      const connectRequest = {
        ...request,
        reconnectAttempts: sshSettings.reconnectEnabled ? sshSettings.reconnectAttempts : 0,
        connectTimeoutMs: sshSettings.connectTimeoutMs,
      };
      const response = shareFrom
        ? await invoke<SshConnectResponse>("ssh_open_shared", { authEvents, sourceTerminalId: shareFrom, request: connectRequest, inStartupDirectory })
        : await invoke<SshConnectResponse>(overMosh ? "mosh_connect" : "ssh_connect", { authEvents, request: connectRequest });
      recordAudit("sessionOpened", "SSH");
      const terminalLabel = save?.name ?? label ?? `${request.username}@${response.host}`;
      const terminal = createWorkspaceTerminal({
        label: terminalLabel,
        remoteSessionId: response.terminalId,
        remoteProtocol: overMosh ? "mosh" : "ssh",
        remoteHost: response.host,
        reopen: { kind: "ssh", request: reopenRequest, label: terminalLabel, origin: origin && { hue: origin.hue, savedId: origin.savedId } },
        hue: origin?.hue,
        savedId: origin?.savedId,
        unsaved: origin?.savedId ? undefined : { kind: "ssh", request: reopenRequest },
      });
      addTerminalTab(terminal, origin?.replaces);
      if (!origin?.replaces) setQuickConnect(null);
      if (save) await saveTab(terminal.id, { kind: "ssh", request }, save);
      return null;
    } catch (error) {
      recordAudit("connectionFailed", "SSH");
      const failure = error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error as SshConnectFailure
        : { message: String(error) };
      const manager = failure.refusedCredential && managerOf(failure.refusedCredential);
      setConnectionError(manager ? t("{message} The password comes from {manager}. Update it there.", { message: failure.message, manager }) : failure.message);
      return failure;
    }
  }, [addTerminalTab, recordAudit, saveTab]);

  const askRefusedPassword = useCallback(async (credentialId: string, host: string) => {
    try {
      return await renewPassword(credentialId, host);
    } catch (error) {
      setConnectionError(t("The password could not be saved: {error}", { error: String(error) }));
      return false;
    }
  }, []);

  // Every hop may present a new key, so review them one at a time.
  const acceptedHostKeysRef = useRef<ObservedHostKey[]>([]);
  const connectNewSsh = useCallback(async (request: SshConnectRequest, save?: SaveAs, label?: string, origin?: TerminalOrigin): Promise<SshConnectFailure | null> => {
    for (;;) {
      const failure = await connectSsh(request, save, label, origin);
      if (!failure) return null;
      if (failure.refusedCredential && await askRefusedPassword(failure.refusedCredential, request.host)) continue;
      const key = failure.observedHostKey;
      if (!key) return failure;
      const history = hostKeyHistory(key, [
        ...acceptedHostKeysRef.current,
        ...savedSessions.flatMap(({ hostname, port, pinned_fingerprint: fingerprint }) => fingerprint ? [{ host: hostname, port, fingerprint }] : []),
      ]);
      if (history === "changed") {
        const message = t("The key of {host}:{port} is not the one you trusted before. Someone may be intercepting the connection. If the server was reinstalled, update the key in its saved session.", { host: key.host, port: key.port });
        setConnectionError(message);
        return { message };
      }
      setConnectionError(null);
      if (history === "new" && !await confirmAction(hostKeyQuestion([key], Boolean(save)), t("Trust this server?"), t("Trust and connect"))) return failure;
      acceptedHostKeysRef.current.push(key);
      const pinned = pinObservedHostKey(request, key);
      if (!pinned) return failure;
      request = pinned;
    }
  }, [askRefusedPassword, connectSsh, savedSessions]);

  const connectTelnet = useCallback(async (request: TelnetConnectRequest, save?: SaveAs | null, profileId?: string, again?: { label: string; replaces?: string }): Promise<boolean> => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) {
      setConnectionError(t("Telnet connections require the desktop runtime."));
      return false;
    }
    try {
      if (!await approveSignIn(profileId, request.signIn, request.host)) return false;
      const response = await invoke<TelnetConnectResponse>("telnet_connect", { request });
      recordAudit("sessionOpened", "TELNET");
      const label = save?.name ?? again?.label ?? t("Telnet · {host}", { host: response.host });
      const terminal = createWorkspaceTerminal({
        label,
        remoteSessionId: response.terminalId,
        remoteProtocol: "telnet",
        remoteHost: response.host,
        reopen: { kind: "telnet", request, label, profileId },
        profileId,
        unsaved: profileId ? undefined : { kind: "telnet", request },
      });
      addTerminalTab(terminal, again?.replaces);
      if (!again?.replaces) setQuickConnect(null);
      setSessionNotice(t("Connected over Telnet. This connection is unencrypted."));
      if (save) await saveTab(terminal.id, { kind: "telnet", request }, save);
      return true;
    } catch (error) {
      recordAudit("connectionFailed", "TELNET");
      setConnectionError(String(error));
      return false;
    }
  }, [addTerminalTab, recordAudit, saveTab]);

  const connectFtp = useCallback(async (wanted: FtpConnectRequest, save?: SaveAs | null, saved?: { label: string; savedId?: string }): Promise<boolean> => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) {
      setConnectionError(t("FTP connections require the desktop runtime."));
      return false;
    }
    try {
      const { terminalId, host, request } = await openFtp(wanted, setConnectionError);
      recordAudit("sessionOpened", "FTP");
      const label = save?.name ?? saved?.label ?? `FTP · ${host}`;
      const terminal = createWorkspaceTerminal({
        label,
        remoteSessionId: terminalId,
        remoteProtocol: "ftp",
        remoteHost: host,
        reopen: { kind: "ftp", request, label, savedId: saved?.savedId },
        savedId: saved?.savedId,
        unsaved: saved?.savedId ? undefined : { kind: "ftp", request },
      });
      addTerminalTab(terminal);
      setQuickConnect(null);
      if (request.security === "none") setSessionNotice(t("Connected over FTP. This connection is not encrypted."));
      if (save) await saveTab(terminal.id, { kind: "ftp", request }, save);
      const session = savedSessionsRef.current.find(({ id }) => id === saved?.savedId);
      const updated = session && withCertificate(session, request.trustedCertificate);
      if (updated) {
        await invoke("session_save", { session: updated, original: session });
        refreshSavedSessions();
      }
      return true;
    } catch (error) {
      recordAudit("connectionFailed", "FTP");
      setConnectionError(error && typeof error === "object" && "message" in error ? String(error.message) : String(error));
      return false;
    }
  }, [addTerminalTab, recordAudit, refreshSavedSessions, saveTab]);

  const connectWeb = useCallback(async (request: WebOptions, save?: SaveAs | null, saved?: { label: string; savedId?: string }) => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) return setConnectionError(t("Web pages require the desktop runtime."));
    const label = save?.name ?? saved?.label ?? hostOf(request.address);
    const terminal = createWorkspaceTerminal({
      label,
      pinnedLabel: Boolean(save || saved?.savedId),
      remoteProtocol: "web",
      remoteHost: hostOf(request.address),
      reopen: { kind: "web", request, label, savedId: saved?.savedId },
      savedId: saved?.savedId,
      unsaved: saved?.savedId ? undefined : { kind: "web", request },
    });
    addTerminalTab(terminal);
    setQuickConnect(null);
    recordAudit("sessionOpened", "WEB");
    if (save) await saveTab(terminal.id, { kind: "web", request }, save);
  }, [addTerminalTab, recordAudit, saveTab]);

  /** Keeps the certificate that the user trusted in the tab, and in its saved session. */
  const trustPage = useCallback(async (id: string, web: WebOptions) => {
    const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
    setTerminalTabs((tabs) => tabs.map((terminal) => terminal.id !== id || terminal.reopen?.kind !== "web" ? terminal : { ...terminal, reopen: { ...terminal.reopen, request: web }, unsaved: terminal.unsaved && { kind: "web", request: web } }));
    const session = savedSessionsRef.current.find((item) => item.id === tab?.savedId);
    if (!session?.options?.web) return;
    const { trusted_certificate } = web;
    try {
      await invoke("session_save", { session: { ...session, options: { ...session.options, web: { ...session.options.web, trusted_certificate } } }, original: session });
      refreshSavedSessions();
    } catch (error) {
      setConnectionError(t("The certificate could not be saved in the session: {error}", { error: String(error) }));
    }
  }, [refreshSavedSessions]);

  const connectSerial = useCallback(async (request: SerialConnectRequest, save?: SaveAs | null, profileId?: string, again?: { label: string; replaces?: string }) => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) {
      setConnectionError(t("Serial connections require the desktop runtime."));
      return;
    }
    try {
      if (!await approveSignIn(profileId, request.signIn, request.device)) return;
      // A line that dropped keeps its device until it is closed.
      const dropped = droppedTab(terminalTabsRef.current, profileId, activeTerminalIdRef.current);
      if (dropped?.remoteSessionId) await invoke("serial_close", { terminalId: dropped.remoteSessionId }).catch(() => undefined);
      const response = await invoke<SerialConnectResponse>("serial_connect", { request });
      recordAudit("sessionOpened", "SERIAL");
      const label = save?.name ?? again?.label ?? t("Serial · {device}", { device: response.device });
      const terminal = createWorkspaceTerminal({
        label,
        remoteSessionId: response.terminalId,
        remoteProtocol: "serial",
        remoteHost: response.device,
        reopen: { kind: "serial", request, label, profileId },
        profileId,
        unsaved: profileId ? undefined : { kind: "serial", request },
      });
      addTerminalTab(terminal, again?.replaces);
      if (!again?.replaces) setQuickConnect(null);
      setSessionNotice(t("Connected to {device}. Serial traffic is not encrypted by MobaRust.", { device: response.device }));
      if (save) await saveTab(terminal.id, { kind: "serial", request }, save);
    } catch (error) {
      recordAudit("connectionFailed", "SERIAL");
      setConnectionError(String(error));
    }
  }, [addTerminalTab, recordAudit, saveTab]);

  const connectRemoteDesktop = useCallback(async (request: RemoteDesktopConnectRequest, options: DesktopOptions, save?: SaveAs | null, saved?: { label: string; savedId?: string }) => {
    setConnectionError(null);
    setSessionNotice(null);
    recordAudit("sessionOpened", request.protocol.toUpperCase());
    const label = save?.name ?? saved?.label ?? `${request.protocol.toUpperCase()} · ${request.host}`;
    const terminal = createWorkspaceTerminal({
      label,
      remoteProtocol: request.protocol,
      remoteHost: request.host,
      reopen: { kind: "desktop", request, options, label, savedId: saved?.savedId },
      savedId: saved?.savedId,
      unsaved: saved?.savedId ? undefined : { kind: "desktop", request, options },
    });
    addTerminalTab(terminal);
    setQuickConnect(null);
    if (save) await saveTab(terminal.id, { kind: "desktop", request, options }, save);
  }, [addTerminalTab, recordAudit, saveTab]);

  /** Keeps what the user answered while a remote desktop connected in the tab, and in its saved session. */
  const learnDesktop = useCallback(async (id: string, request: RemoteDesktopConnectRequest, options: DesktopOptions) => {
    const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
    setTerminalTabs((tabs) => tabs.map((terminal) => terminal.id !== id || terminal.reopen?.kind !== "desktop" ? terminal : { ...terminal, reopen: { ...terminal.reopen, request, options }, unsaved: terminal.unsaved && { kind: "desktop", request, options } }));
    const session = savedSessionsRef.current.find((item) => item.id === tab?.savedId);
    if (!session) return;
    try {
      await invoke("session_save", { session: withDesktop(session, request, options), original: session });
      refreshSavedSessions();
    } catch (error) {
      setConnectionError(t("Your answer could not be saved in the session: {error}", { error: String(error) }));
    }
  }, [refreshSavedSessions]);

  const submitConnection = useCallback(async (target: ConnectionTarget, save: SaveAs | undefined, connect: boolean) => {
    if (!connect && save) {
      try {
        await saveConnection(target, save);
        setQuickConnect(null);
        setConnectionError(null);
        setSessionNotice(t("Saved {name}.", { name: save.name }));
      } catch (error) {
        setConnectionError(t("The session could not be saved: {error}", { error: String(error) }));
      }
    } else if (target.kind === "ssh") await connectNewSsh(target.request, save);
    else if (target.kind === "ftp") await connectFtp(target.request, save);
    else if (target.kind === "web") await connectWeb(target.request, save);
    else if (target.kind === "telnet") await connectTelnet(target.request, save);
    else if (target.kind === "serial") await connectSerial(target.request, save);
    else await connectRemoteDesktop(target.request, target.options, save);
  }, [connectFtp, connectNewSsh, connectRemoteDesktop, connectSerial, connectTelnet, connectWeb, saveConnection]);

  /** One line at the top of the window. Resolves to true once the text has been used. */
  const connectFromText = useCallback(async (text: string): Promise<boolean> => {
    if (/^\s*https?:\/\//i.test(text)) {
      try {
        await connectWeb({ address: webAddress(text) });
        return true;
      } catch (error) {
        setConnectionError(error instanceof Error ? error.message : String(error));
        return false;
      }
    }
    let target: QuickConnectUri;
    try {
      target = parseQuickConnectUri(text);
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : String(error));
      return false;
    }
    const { protocol, host, port, username } = target;
    if (protocol === "telnet") return connectTelnet({ host, port, terminal: "xterm-256color", encoding: "utf-8", columns: 120, rows: 32 });
    const method = readUiPref("sshAuthMethod");
    // A key file, a user name or desktop options are still needed: ask for them.
    if (protocol !== "ssh" || !username || method === "privateKey") {
      setConnectionError(null);
      setQuickConnect({ target });
      return true;
    }
    return !await connectNewSsh({ host, port, username, auth: { method: method === "agent" ? "agent" : "keyboardInteractivePrompt" }, environment: [], cols: 120, rows: 32 });
  }, [connectNewSsh, connectTelnet, connectWeb]);

  const importOpenSshConfig = useCallback(async () => {
    if (!IS_TAURI) return;
    const requestedPath = await promptText(t("OpenSSH config path (explicit path only; never read automatically)"), "");
    if (requestedPath === null || !requestedPath.trim()) return;
    try {
      const report = await invoke<OpenSshImportReport>("session_import_openssh", {
        payload: { path: requestedPath },
      });
      refreshSavedSessions();
      const warnings = [
        report.skippedHosts.length > 0 ? t("{count} skipped", { count: report.skippedHosts.length }) : "",
        report.unsupportedDirectives.length > 0 ? tn(report.unsupportedDirectives.length, "{n} unsupported directive", "{n} unsupported directives") : "",
      ].filter(Boolean);
      const message = tn(report.imported.length, "Imported {n} OpenSSH profile{what}.", "Imported {n} OpenSSH profiles{what}.", { what: warnings.length > 0 ? ` · ${warnings.join(" · ")}` : "" });
      const total = report.skippedHosts.length + report.unsupportedDirectives.length;
      const details = [
        ...report.skippedHosts.slice(0, 20).map((host) => t("Skipped: {host}", { host })),
        ...report.unsupportedDirectives.slice(0, Math.max(0, 20 - report.skippedHosts.length)).map((directive) => t("Unsupported directive: {directive}", { directive })),
      ];
      setSessionNotice(total > 0 ? { message, details, total } : message);
      setConnectionError(null);
    } catch (error) {
      setSessionNotice(null);
      setConnectionError(String(error));
    }
  }, [refreshSavedSessions]);

  const exportSessions = useCallback(async () => {
    if (!IS_TAURI) return;
    if (!await confirmAction(t("Export session metadata? The file contains no passwords or private keys, but may include credential references, key paths, and known_hosts paths. Continue only if this destination is trusted."))) return;
    try {
      const json = await invoke<string>("session_export");
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        setSessionNotice(t("Secret-free session definitions copied to the clipboard; credential material is not included."));
      } else {
        await promptText(t("Copy this secret-free MobaRust session export"), json, { multiline: true, readOnly: true });
      }
    } catch (error) {
      setConnectionError(t("Session export failed: {error}", { error: String(error) }));
    }
  }, []);

  const exportCsv = useCallback(async () => {
    try {
      if (await invoke<boolean>("local_export_text", { suggestedName: "mobarust-sessions.csv", text: await invoke<string>("session_export_csv") })) setSessionNotice(t("Saved the session list as a CSV file. It has names, hosts and folders, and no passwords."));
    } catch (error) {
      setConnectionError(t("The session list could not be exported: {error}", { error: String(error) }));
    }
  }, []);

  const importSessions = useCallback(async () => {
    if (!IS_TAURI) return;
    const json = await promptText(t("Paste a secret-free MobaRust session export JSON. Existing session IDs stay unchanged."), "", { multiline: true });
    if (!json?.trim()) return;
    try {
      const report = await invoke<SessionImportReport>("session_import", { payload: { json } });
      refreshSavedSessions();
      const message = tn(report.importedCount, "Imported {n} session{what}.", "Imported {n} sessions{what}.", { what: report.skipped.length > 0 ? t(" · {count} skipped", { count: report.skipped.length }) : "" });
      setSessionNotice(report.skipped.length > 0 ? { message, details: report.skipped.slice(0, 20), total: report.skipped.length } : message);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Session import failed: {error}", { error: String(error) }));
    }
  }, [refreshSavedSessions]);

  const restoreSessions = useCallback(async () => {
    const json = await promptText(t("Paste a saved MobaRust session export. Restoring it will keep a copy of the damaged session file."), "", { multiline: true });
    if (!json?.trim()) return;
    try {
      const backup = await invoke<string>("session_restore", { payload: { json } });
      refreshSavedSessions();
      setSessionNotice(t("Sessions restored. The original file was saved at {backup}.", { backup }));
      setConnectionError(null);
    } catch (error) {
      setConnectionError(t("Session recovery failed: {error}", { error: String(error) }));
    }
  }, [refreshSavedSessions]);

  const toggleFavorite = useCallback(async (session: SessionListItem) => {
    if (!IS_TAURI || !session.id) return;
    try {
      await invoke("session_set_favorite", { sessionId: session.id, favorite: !session.favorite });
      refreshSavedSessions();
    } catch (error) {
      setConnectionError(t("Favorite update failed: {error}", { error: String(error) }));
    }
  }, [refreshSavedSessions]);

  const touchSavedSession = useCallback((sessionId: string) => {
    if (!IS_TAURI) return;
    void invoke<boolean>("session_touch", { sessionId })
      .then((touched) => {
        if (touched) refreshSavedSessions();
      })
      .catch(() => undefined);
  }, [refreshSavedSessions]);

  const openSavedLocalSession = useCallback(async (session: SavedSession) => {
    const startupCommand = session.startup_command?.trim();
    const macroAtApproval = macroRunRef.current;
    const stillAllowed = () => !macroAtApproval || (!macroCancelRef.current && macroRunRef.current === macroAtApproval);
    if (!startupPreapproved(session.id, startupCommand) && !await confirmSessionStartup(startupCommand, t("the new local shell"), stillAllowed)) return;
    if (!stillAllowed()) return;
    recordAudit("sessionOpened", "LOCAL", session.id);
    touchSavedSession(session.id);
    startNewTerminal({
      type: "default",
      cwd: session.startup_directory?.trim() ? session.startup_directory : undefined,
      environment: session.environment?.length ? session.environment : undefined,
      startupCommand: startupCommand || undefined,
    }, session.name, session.id);
  }, [recordAudit, startNewTerminal, touchSavedSession]);

  const saveEditedSession = useCallback(async (original: SavedSession, session: SavedSession, accent: SessionAccent, runWithoutAsking: boolean) => {
    await invoke<SavedSession>("session_save", { session, original });
    updateSessionAccent(session.id, accent);
    preapproveStartup(session.id, runWithoutAsking ? session.startup_command : null);
    const program = proxyProgram({ ssh: session.options?.ssh });
    // Whoever typed a new command here wants it to run.
    if (program !== proxyProgram({ ssh: original.options?.ssh })) preapproveStartup(proxyApproval(session.id), program);
    setEditingSession(null);
    refreshSavedSessions();
    setSessionNotice(t("Saved {name}.", { name: session.name }));
  }, [refreshSavedSessions, updateSessionAccent]);

  const duplicateSavedSession = useCallback(async (session: SavedSession): Promise<string | null> => {
    const name = await promptText(t("Name for the copied saved profile"), t("{name} (copy)", { name: session.name }));
    if (!name?.trim()) return null;
    const copy = await invoke<SavedSession>("session_save", { session: {
      ...session, id: crypto.randomUUID(), name: name.trim(), last_used_at: null,
    } });
    const accent = sessionAccents.get(session.id);
    if (accent) updateSessionAccent(copy.id, accent);
    refreshSavedSessions();
    return copy.name;
  }, [refreshSavedSessions, sessionAccents, updateSessionAccent]);

  const closeBatchEditor = useCallback(() => {
    setBatchEditorOpen(false);
    requestAnimationFrame(() => batchEditorButtonRef.current?.focus());
  }, []);

  const applyBatchSessionEdit = useCallback(async (edit: SessionBatchEdit) => {
    const updated = await invoke<number>("session_edit_many", { edit });
    refreshSavedSessions();
    closeBatchEditor();
    setSessionNotice(updated ? tn(updated, "Updated {n} saved profile.", "Updated {n} saved profiles.") : t("The selected profiles already use those settings."));
    setConnectionError(null);
  }, [closeBatchEditor, refreshSavedSessions]);

  const deleteSavedSession = useCallback(async (session: SavedSession) => {
    if (!IS_TAURI || !await confirmAction(t("“{name}” leaves the list, with its settings. Open tabs stay open.", { name: session.name }), t("Delete saved session?"), t("Delete"))) return;
    if (!await confirmGuarded(environmentOf(session, settingsRef.current.folderMarks), t("The saved session “{name}” and its settings are deleted.", { name: session.name }), t("Delete"))) return;
    try {
      await invoke<boolean>("session_delete", { sessionId: session.id });
      updateSessionAccent(session.id, "default");
      if (editingSession?.id === session.id) setEditingSession(null);
      refreshSavedSessions();
      setSessionNotice(t("Deleted {name}.", { name: session.name }));
    } catch (error) {
      setConnectionError(t("Session deletion failed: {error}", { error: String(error) }));
    }
  }, [editingSession?.id, refreshSavedSessions, updateSessionAccent]);

  const reviewSavedHostKeys = useCallback(async (reviews: Array<{ key: SshHostKeyInspection; sessions: SavedSession[] }>) => {
    const question = hostKeyQuestion(reviews.map(({ key, sessions }) => ({ ...key, sessions: sessions.map((session) => session.name) })));
    if (!await confirmAction(question, tn(reviews.length, "Trust this server?", "Trust these {n} servers?"), t("Trust and connect"))) return false;
    let pinned = false;
    for (const { key, sessions } of reviews) {
      for (const session of sessions) {
        try {
          await invoke<SavedSession>("session_pin_host_key", { ...key, sessionId: session.id });
          pinned = true;
        } catch (error) {
          setConnectionError(t("Could not save the host key for {host}:{port}. {error}", { host: key.host, port: key.port, error: String(error) }));
        }
      }
    }
    if (pinned) refreshSavedSessions();
    return pinned;
  }, [refreshSavedSessions]);

  const connectSavedSession = useCallback(async (session: SavedSession, reviewFirstKey = false, catalog = savedSessions) => {
    if (session.protocol === "LOCAL") {
      return openSavedLocalSession(session);
    }
    recordAudit("sessionOpened", session.protocol, session.id);
    touchSavedSession(session.id);
    if (session.protocol === "TELNET") {
      const profile = session.telnet_profile;
      if (!profile || session.port === 0) {
        setConnectionError(t("This Telnet profile has no saved terminal parameters."));
        return;
      }
      await connectTelnet({
        host: session.hostname,
        port: session.port,
        terminal: profile.terminal,
        encoding: profile.encoding,
        columns: profile.columns,
        rows: profile.rows,
        signIn: session.options?.sign_in,
      }, null, session.id);
      return;
    }
    if (session.protocol === "FTP") {
      await connectFtp(ftpRequestFrom(session), null, { label: session.name, savedId: session.id });
      return;
    }
    if (session.protocol === "WEB") {
      const web = session.options?.web;
      if (!web) return setConnectionError(t("This session has no web address. Edit it first."));
      return connectWeb(web, null, { label: session.name, savedId: session.id });
    }
    if (session.protocol === "SERIAL") {
      const profile = session.serial_profile;
      if (!profile) {
        setConnectionError(t("This serial profile has no saved device parameters."));
        return;
      }
      return connectSerial({
        ...serialFrom(profile),
        signIn: session.options?.sign_in,
      }, null, session.id);
    }
    if (session.protocol === "RDP" || session.protocol === "VNC") {
      const form = desktopFormFrom(session);
      const parsed = parseRemoteDesktopProfile(session.protocol, form);
      if (!parsed.ok) return setConnectionError(parsed.error);
      return connectRemoteDesktop(desktopRequest({
        protocol: session.protocol === "RDP" ? "rdp" : "vnc",
        host: session.hostname,
        port: session.port || (session.protocol === "RDP" ? 3389 : 5900),
        username: form.username,
        credentialId: form.credentialId || undefined,
      }, parsed.profile), form.options, null, { label: session.name, savedId: session.id });
    }
    const origin = { hue: groupHue(session.folder), savedId: session.id };
    let current = session;
    for (;;) {
      const request = requestFromSavedSession(current, catalog);
      if (!request) {
        const message = current.username?.trim() ? t("This SSH profile has incomplete authentication or an unresolved, cyclic, or oversized jump chain (maximum 8 hosts).") : t("This SSH profile has no username; edit it before connecting.");
        setConnectionError(message);
        return { message };
      }
      const result = await connectSsh(request, null, current.name, origin);
      if (reviewFirstKey && result?.refusedCredential && await askRefusedPassword(result.refusedCredential, request.host)) continue;
      const key = result?.observedHostKey;
      const owner = key && hostKeyOwner(key, current, catalog);
      if (!reviewFirstKey || !owner || !await reviewSavedHostKeys([{ key, sessions: [owner] }])) return result;
      // Pinning changed the stored profile, so continue from the saved copy.
      try {
        catalog = (await invoke<SessionListResponse>("session_list")).sessions;
      } catch (error) {
        const message = String(error);
        setConnectionError(message);
        return { message };
      }
      const saved = catalog.find((candidate) => candidate.id === session.id);
      if (!saved) return result;
      current = saved;
    }
  }, [askRefusedPassword, connectFtp, connectRemoteDesktop, connectSerial, connectSsh, connectTelnet, connectWeb, openSavedLocalSession, recordAudit, reviewSavedHostKeys, savedSessions, touchSavedSession]);

  const agentSettings = settings.agents ?? NO_AGENTS;
  const updateSettings = settings.updates ?? USUAL_UPDATES;
  const updates = useUpdates(updateSettings);
  const agents = useAgents({ settings: settings.agents, sessions: savedSessions, connectTimeoutMs: settings.ssh.connectTimeoutMs, onError: setConnectionError });
  const tunnels = useTunnels({ sessions: savedSessions, tabs: terminalTabs, connectTimeoutMs: settings.ssh.connectTimeoutMs, trustKeys: reviewSavedHostKeys, askRefusedPassword, onError: setConnectionError, onWaiting: setSessionNotice });
  const savedTunnels = settings.tunnels ?? NO_TUNNELS;
  const startForward = async (terminalId: string, forward: PortForward, keepIn?: SavedSession) => {
    await tunnels.startInTab(terminalId, forward);
    const session = keepIn && savedSessionsRef.current.find(({ id }) => id === keepIn.id);
    if (!session) return;
    const ssh = session.options?.ssh;
    await invoke("session_save", { session: { ...session, options: { ...session.options, ssh: { ...ssh, forwards: [...ssh?.forwards ?? [], { ...forward, auto: true }] } } }, original: session });
    refreshSavedSessions();
  };
  const saveTunnel = async (tunnel: SavedTunnel) => {
    const known = settingsRef.current.tunnels ?? [];
    await saveSettingsPart({ tunnels: known.some(({ id }) => id === tunnel.id) ? known.map((item) => item.id === tunnel.id ? tunnel : item) : [...known, tunnel] });
  };
  const deleteTunnel = async (tunnel: SavedTunnel) => {
    if (!await confirmAction(t("“{name}” is deleted. Its session stays.", { name: tunnel.forward.name || targetOf(tunnel.forward) }), t("Delete saved tunnel?"), t("Delete"))) return;
    if (isOpen(tunnels.events.find(({ tunnelId }) => tunnelId === tunnel.id))) await tunnels.stopSaved(tunnel.id);
    await saveSettingsPart({ tunnels: (settingsRef.current.tunnels ?? []).filter(({ id }) => id !== tunnel.id) }).catch((error) => setConnectionError(String(error)));
  };

  const openingSessionsRef = useRef(new Set<string>());
  const openTabOf = (sessionId: string) => terminalTabsRef.current.find((tab) => (tab.savedId ?? tab.profileId) === sessionId && tab.status !== "closed" && tab.status !== "error");
  const connectConfigSession = useCallback(async (session: SavedSession) => {
    const request = requestFromSavedSession(session, [...savedSessionsRef.current, ...configSessionsRef.current]);
    if (request) return void await connectNewSsh(request, undefined, session.name, { savedId: session.id });
    // The file names no user or a key that needs more: ask for the rest.
    setQuickConnect({ target: { protocol: "ssh", host: session.hostname, port: session.port, username: session.username ?? "" } });
  }, [connectNewSsh]);
  /** Always connects. A double click must not open two tabs. */
  const openAnother = useCallback(async (session: SavedSession) => {
    if (openingSessionsRef.current.has(session.id)) return;
    openingSessionsRef.current.add(session.id);
    try {
      if (configSessionsRef.current.includes(session)) await connectConfigSession(session);
      else await connectSavedSession(session, true);
    } finally { window.setTimeout(() => openingSessionsRef.current.delete(session.id), 500); }
  }, [connectConfigSession, connectSavedSession]);
  /** For a click in the list: goes to the open tab of the session, or connects. */
  const openSavedSession = useCallback(async (session: SavedSession) => {
    const open = openTabOf(session.id);
    if (open) return showTerminalTab(open.id);
    await openAnother(session);
  }, [openAnother, showTerminalTab]);
  /** Connects a tab that waits since its workspace was opened. */
  const connectColdTab = useCallback((id: string) => {
    const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
    if (!tab) return;
    const session = savedSessionsRef.current.find((item) => item.id === (tab.savedId ?? tab.profileId));
    showTerminalTab(id);
    if (session) return void openAnother(session);
    if (tab.remoteProtocol) return setConnectionError(t("The saved session of this tab was deleted."));
    setTerminalTabs((tabs) => tabs.map((terminal) => terminal.id === id ? { ...terminal, cold: undefined, status: "starting" } : terminal));
  }, [openAnother, showTerminalTab]);

  /** `replaces` names the tab that a Telnet, serial or local session goes on in. */
  const reopenSpec = useCallback(async (spec: ReopenSpec, replaces?: string) => {
    if (spec.kind === "ssh") await connectSsh(spec.request, null, spec.label, spec.origin);
    else if (spec.kind === "ftp") await connectFtp(spec.request, null, spec);
    else if (spec.kind === "web") await connectWeb(spec.request, null, spec);
    else if (spec.kind === "desktop") await connectRemoteDesktop(spec.request, spec.options, null, spec);
    else if (spec.kind === "telnet") await connectTelnet(spec.request, null, spec.profileId, { label: spec.label, replaces });
    else if (spec.kind === "serial") await connectSerial(spec.request, null, spec.profileId, { label: spec.label, replaces });
    else startNewTerminal(spec.target, spec.label, spec.savedId, replaces);
  }, [connectFtp, connectRemoteDesktop, connectSerial, connectSsh, connectTelnet, connectWeb, startNewTerminal]);

  const openTerminalIn = useCallback((folder: string) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === selectedTerminalId);
    if (!terminal?.remoteSessionId || terminal.reopen?.kind !== "ssh") return;
    const { request, origin } = terminal.reopen;
    const here = { ...request, startupDirectory: folder, startupCommand: undefined, signIn: undefined, ssh: { ...request.ssh, start: undefined } };
    void connectSsh(here, null, folder.split("/").pop() || folder, origin, terminal.remoteSessionId, true);
  }, [connectSsh, selectedTerminalId]);

  const openSharedShell = useCallback((workspaceId: string) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === workspaceId);
    if (!terminal?.remoteSessionId || terminal.reopen?.kind !== "ssh") return;
    void connectSsh(terminal.reopen.request, null, terminal.reopen.label, terminal.reopen.origin, terminal.remoteSessionId);
  }, [connectSsh]);

  const reopenClosedTerminal = useCallback(() => {
    const spec = closedTabs[closedTabs.length - 1];
    if (!spec) {
      setSessionNotice(t("No recently closed tabs to reopen."));
      return;
    }
    setClosedTabs((current) => current.slice(0, -1));
    void reopenSpec(spec);
  }, [closedTabs, reopenSpec]);

  // Only this window can ask for a password. A terminal in its own window may
  // need one to connect again, so this window comes to the front for it.
  const askedForRef = useRef<string | null>(null);
  useEffect(() => onQuestion(() => {
    const tab = terminalTabsRef.current.find((item) => item.detached && item.connectingAgain);
    if (!tab || !IS_TAURI) return;
    askedForRef.current = tab.id;
    void getCurrentWindow().setFocus().catch(() => undefined);
  }), []);

  /** Connects a tab again. A terminal stays where it is and keeps its text. */
  const reconnectTerminal = useCallback(async (workspaceId: string) => {
    const tab = terminalTabsRef.current.find((item) => item.id === workspaceId);
    if (!tab || tab.connectingAgain) return;
    if (tab.cold) return connectColdTab(workspaceId);
    const spec = reopenOf(tab);
    // A device takes one line at a time: one that works would have to be closed first.
    if (!spec || (spec.kind === "serial" && tab.status === "connected")) {
      setConnectionError(t("This tab cannot be reconnected automatically; reopen its saved session instead."));
      return;
    }
    const mark = (connectingAgain: boolean) => {
      const change = (tabs: WorkspaceTerminal[]) => tabs.map((item) => item.id === workspaceId ? { ...item, connectingAgain } : item);
      terminalTabsRef.current = change(terminalTabsRef.current);
      setTerminalTabs(change);
    };
    const terminal = () => terminalInstancesRef.current.get(workspaceId)?.terminal;
    mark(true);
    terminal()?.scrollToBottom();
    try {
      if (!await confirmGuarded(guardOf(workspaceId), t("The connection of “{label}” ends and starts again.", { label: tab.label }), t("Reconnect"))) return;
      setConnectionError(null);
      if (!hasTerminal(tab.remoteProtocol)) {
        closeTerminal(workspaceId);
        await reopenSpec(spec);
      } else if (spec.kind === "ssh") {
        const failure = await connectNewSsh(spec.request, undefined, spec.label, { ...spec.origin, replaces: workspaceId });
        const detail = sanitizeTerminalErrorDetail(failure?.message);
        // A window of its own shows no messages, so the terminal says it as well.
        if (detail && tab.status !== "connected") terminal()?.writeln(`\r\n\x1b[38;5;203m${detail}\x1b[0m`);
      } else if ((spec.kind === "telnet" || spec.kind === "serial") && tab.status !== "connected"
        && await invoke(`${spec.kind}_reconnect`, { terminalId: tab.remoteSessionId }).then(() => true, () => false)) {
        // The native side kept the line. Its events tell how this ends.
        setSessionNotice(spec.kind === "telnet" ? t("Telnet reconnect requested. Traffic remains unencrypted.") : t("Serial reconnect requested. The device remains local and unencrypted."));
      } else await reopenSpec(spec, workspaceId);
    } finally {
      mark(false);
      if (askedForRef.current === workspaceId) {
        askedForRef.current = null;
        focusDetachedRef.current(workspaceId);
      }
    }
  }, [closeTerminal, connectColdTab, connectNewSsh, guardOf, reopenSpec]);
  reconnectTerminalRef.current = reconnectTerminal;

  /** Opens sessions with a progress list. New servers are reviewed once for all of them. */
  const openSessions = useCallback(async (title: string, members: GroupMember[]) => {
    if (groupRun?.running) {
      setConnectionError(t("A session group is already opening. Cancel it before starting another."));
      return;
    }
    groupMembersRef.current = new Map(members.map((member) => [memberId(member), member]));
    groupCancelRef.current = false;
    const update = (id: string, patch: Partial<GroupRunItem>) => setGroupRun((current) => current && { ...current, items: current.items.map((item) => item.id === id ? { ...item, ...patch } : item) });
    setGroupRun({ folder: title, running: true, items: members.map((member) => ({ id: memberId(member), name: member.session.name, status: "queued" })) });
    let catalog = savedSessions;
    let pending = members;
    while (pending.length > 0) {
      const refused = new Set<string>();
      const reviews = new Map<string, { key: SshHostKeyInspection; sessions: SavedSession[] }>();
      await runBounded(pending, GROUP_OPEN_CONCURRENCY, async (member) => {
        const { session, tabId } = member;
        const id = memberId(member);
        update(id, { status: "connecting" });
        if (tabId) connectingInPlaceRef.current.add(session.id);
        const answer = await connectSavedSession(session, false, catalog);
        if (tabId) connectingInPlaceRef.current.delete(session.id);
        const result = answer ?? (tabId && terminalTabsRef.current.some((tab) => tab.id === tabId && tab.cold) ? { message: t("It could not be opened.") } : undefined);
        const key = result?.observedHostKey;
        const owner = key && hostKeyOwner(key, session, catalog);
        if (owner) {
          const server = JSON.stringify([key.host, key.port, key.fingerprint]);
          const review = reviews.get(server) ?? { key, sessions: [] };
          if (!review.sessions.includes(owner)) review.sessions.push(owner);
          reviews.set(server, review);
          refused.add(id);
        }
        update(id, owner ? { status: "new server", error: result } : result ? { status: "failed", error: result } : { status: "connected" });
      }, () => groupCancelRef.current, (member) => update(memberId(member), { status: "cancelled" }));
      if (refused.size === 0 || groupCancelRef.current) break;
      // Servers seen for the first time: ask once for the whole group, then continue.
      setConnectionError(null);
      if (!await reviewSavedHostKeys([...reviews.values()])) break;
      try {
        catalog = (await invoke<SessionListResponse>("session_list")).sessions;
      } catch (error) {
        setConnectionError(String(error));
        break;
      }
      pending = pending.filter((member) => refused.has(memberId(member))).flatMap((member) => {
        const session = catalog.find(({ id }) => id === member.session.id);
        return session ? [{ ...member, session }] : [];
      });
    }
    // Nothing left to act on: the connected tabs speak for themselves.
    setGroupRun((current) => current?.items.some((item) => item.status !== "connected")
      ? { ...current, running: false, items: current.items.map((item) => item.status === "new server" ? { ...item, status: "failed" } : item) }
      : null);
  }, [connectSavedSession, groupRun?.running, reviewSavedHostKeys, savedSessions]);
  const openSessionGroup = useCallback(async (path: string) => {
    const members = savedSessions.filter((session) => session.protocol === "SSH" && inFolder(normalizeFolder(session.folder, "Unfiled"), path));
    if (members.length === 0) return setSessionNotice(t("No saved SSH sessions in \"{path}\".", { path }));
    await openSessions(path, members.map((session) => ({ session })));
  }, [openSessions, savedSessions]);

  const openChosenSessions = useCallback(async (title: string, { ids, split, reuse, broadcast }: GroupChoice) => {
    const sessions = ids.flatMap((id) => savedSessionsRef.current.find((session) => session.id === id) ?? []);
    const members: GroupMember[] = [];
    if (split) {
      const waiting: WorkspaceTerminal[] = [];
      const shown = sessions.map((session) => {
        const open = reuse ? openTabOf(session.id) : undefined;
        if (open) return open.id;
        const tab = coldTab(session);
        waiting.push(tab);
        members.push({ session, tabId: tab.id });
        return tab.id;
      });
      stopBroadcast();
      terminalTabsRef.current = [...terminalTabsRef.current, ...waiting];
      setTerminalTabs((tabs) => [...tabs, ...waiting]);
      changeLayouts((current) => showGrid(current, shown));
      enterPane(shown[0]);
    } else members.push(...sessions.filter((session) => !reuse || !openTabOf(session.id)).map((session) => ({ session })));
    if (members.length > 0) await openSessions(title, members);
    if (!broadcast) return;
    const chosen = split ? layoutTerminalIds(tabLayoutsRef.current.shown) : terminalTabsRef.current.filter((tab) => ids.includes(tab.savedId ?? tab.profileId ?? "")).map(({ id }) => id);
    // Only prepared: guarded sessions are left out, and the user still has to start it.
    setBroadcastTargetIds(chosen.filter((id) => terminalTabsRef.current.some((tab) => tab.id === id && !tab.cold && hasTerminal(tab.remoteProtocol)) && !guardOf(id)));
    stopBroadcast();
    setBroadcastOpen(true);
  }, [changeLayouts, enterPane, guardOf, openSessions, stopBroadcast]);

  /** Opens the tabs of a workspace. They wait for the user, or connect at once. */
  const openWorkspaceTabs = useCallback(async (workspace: Workspace, closeOthers: boolean): Promise<boolean> => {
    const { tabs, splits, active, missing } = openWorkspace(workspace, savedSessionsRef.current);
    if (!active) {
      setConnectionError(t("The sessions of “{name}” were deleted, so it has nothing to open.", { name: workspace.name }));
      return false;
    }
    if (closeOthers && !await requestClose(terminalTabsRef.current.filter((tab) => !tab.pinned).map(({ id }) => id))) return false;
    // A plain local shell asks nothing, so it starts right away.
    const added = workspace.cold ? tabs : tabs.map((tab): WorkspaceTerminal => tab.remoteProtocol || tab.savedId ? tab : { ...tab, cold: undefined, status: "starting" });
    const arrange = (current: WorkspaceTerminal[]) => { const all = [...current, ...added]; return [...all.filter((tab) => tab.pinned), ...all.filter((tab) => !tab.pinned)]; };
    terminalTabsRef.current = arrange(terminalTabsRef.current);
    setTerminalTabs(arrange);
    changeLayouts((current) => ({ ...current, parked: [...current.parked, ...splits] }));
    showTerminalTab(active);
    if (missing.length > 0) setSessionNotice(t("Not opened because their sessions were deleted: {missing}.", { missing: missing.join(", ") }));
    if (!workspace.cold) void openSessions(workspace.name, tabs.flatMap((tab) => {
      const session = savedSessionsRef.current.find(({ id }) => id === (tab.savedId ?? tab.profileId));
      return session ? [{ session, tabId: tab.id }] : [];
    }).slice());
    return true;
  }, [changeLayouts, openSessions, requestClose, showTerminalTab]);
  const captureTabs = useCallback((name: string, cold: boolean) => captureWorkspace(name, cold, terminalTabsRef.current, tabLayoutsRef.current, activeTerminalIdRef.current, new Set(savedSessionsRef.current.map(({ id }) => id)), (id) => localFolder(terminalInstancesRef.current.get(id)?.terminal)), []);

  const launchGroupCheckedRef = useRef(false);
  useEffect(() => {
    if (!IS_TAURI || launchGroupCheckedRef.current || savedSessions.length === 0) return;
    launchGroupCheckedRef.current = true;
    void invoke<string | null>("launch_open_group").then((name) => {
      if (!name) return;
      const paths = folderTree(savedSessions.filter((session) => session.protocol === "SSH").map((session) => normalizeFolder(session.folder, "Unfiled"))).map((node) => node.path);
      const resolved = resolveGroupName(name, paths);
      if (resolved.kind === "match") void openSessionGroup(resolved.path);
      else if (resolved.kind === "ambiguous") setConnectionError(t("--open-group “{name}” matches several groups: {paths}. Use the full path, for example “{path}”.", { name, paths: resolved.paths.join(", "), path: resolved.paths[0] }));
      else setConnectionError(t("--open-group “{name}” does not match any session group.", { name }));
    }).catch((error) => setConnectionError(t("Could not read launch arguments: {error}", { error: String(error) })));
  }, [openSessionGroup, savedSessions]);

  const rememberTabs = useCallback(() => {
    // The tabs close one by one while the app quits.
    if (restoreTabs && tabsRestoredRef.current && !closing) writeUiPref("lastTabs", JSON.stringify(captureTabs(t("Last tabs"), false).workspace));
  }, [captureTabs, closing, restoreTabs]);
  useEffect(rememberTabs, [rememberTabs, tabLayouts, terminalTabs]);

  useEffect(() => {
    if (tabsRestoredRef.current || !sessionsLoadedRef.current) return;
    tabsRestoredRef.current = true;
    if (!restoreTabs) return;
    const last = parseLastTabs(readUiPref("lastTabs"), readUiPref("restoreTabsList"));
    if (!last || last.tabs.length === 0) return;
    // The app always starts with one plain shell, which the restored tabs replace.
    const first = terminalTabsRef.current.filter((terminal) => !terminal.remoteProtocol && !terminal.savedId).map(({ id }) => id);
    void openWorkspaceTabs(last, false).then((opened) => {
      if (!opened) return;
      dropTerminals(first);
      setClosedTabs([]);
    });
  }, [dropTerminals, openWorkspaceTabs, restoreTabs, savedSessions]);

  const interfaceSize = settings.appearance.interfaceSize ?? 100;
  useEffect(() => {
    if (IS_TAURI) void invoke("window_set_size_of_interface", { percent: interfaceSize }).catch(() => undefined);
  }, [interfaceSize]);

  // Closing the window asks here first, so the native side has to know when.
  const asksBeforeQuit = terminalTabs.some((tab) => tab.remoteProtocol && (tab.status === "connected" || tab.status === "reconnecting") && (!settings.general.closeWithoutAsking || environmentOfTab(tab)?.guarded));
  useEffect(() => {
    if (IS_TAURI) void invoke("app_ask_before_quit", { ask: asksBeforeQuit }).catch(() => undefined);
  }, [asksBeforeQuit]);

  const writeToExplicitTargets = useCallback(async (targets: MacroTargetBinding[], data: string) => {
    const beforeSend = () => {
      if (macroCancelRef.current) throw new Error("cancelled");
      if (!macroTargetsStillBound(targets, nativeTerminalIdsRef.current, terminalGenerationsRef.current)) {
        throw new Error("a selected terminal changed or closed during the macro; this action was not sent");
      }
    };
    beforeSend();
    await settleTerminalWrites(targets.map((target) => writeTerminalInput(target.workspaceId, target.nativeId, data, beforeSend)));
  }, [writeTerminalInput]);

  const runMacro = useCallback(async (record: MacroRecord, targetIds: string[]) => {
    const names = targetIds.filter(guardOf).map((id) => terminalTabsRef.current.find((terminal) => terminal.id === id)?.label);
    if (names.length > 0 && !await confirmGuarded(targetIds.map(guardOf).find(Boolean), t("The macro “{title}” types in {names}.", { title: record.title, names: names.join(", ") }), t("Run macro"))) return;
    if (macroRunRef.current) {
      setConnectionError(t("A macro is already running. Cancel it before starting another one."));
      return;
    }
    const targets = [...new Set(targetIds)];
    if (targets.length === 0) {
      setConnectionError(t("Select at least one ready terminal before running a macro."));
      return;
    }
    const targetBindings = pinMacroTargets(targets, nativeTerminalIdsRef.current, terminalGenerationsRef.current);
    if (!targetBindings || targetBindings.some(({ workspaceId }) => terminalAuditStateRef.current.get(workspaceId) !== "connected")) {
      setConnectionError(t("The macro was not started because every selected terminal must be ready."));
      return;
    }
    const targetLabels = targets.map((id) => terminalTabsRef.current.find((terminal) => terminal.id === id)?.label ?? id);
    const warning = record.actions.some((action) => action.kind === "executeCommand" || action.kind === "openSession" || action.kind === "switchWorkspace")
      ? t("Macro “{title}” includes command or session-control actions. Run it on {targetLabels}?", { title: record.title, targetLabels: targetLabels.join(", ") })
      : t("Run macro “{title}” on {targetLabels}?", { title: record.title, targetLabels: targetLabels.join(", ") });
    const approvalNote = record.approval === "eachAction" ? t("Every action will ask for approval before it runs.") : t("Execution is visible and can be cancelled.");
    if (!await confirmAction(t("{warning}\n\n{approvalNote} Do not include passwords or tokens in macro text.", { warning, approvalNote }))) return;
    if (macroRunRef.current || !macroTargetsStillBound(targetBindings, nativeTerminalIdsRef.current, terminalGenerationsRef.current)) {
      setConnectionError(t("The macro was not started because a selected terminal changed or another macro started during approval."));
      return;
    }

    const keyData: Record<MacroKey, string> = {
      enter: "\r",
      escape: "\x1b",
      tab: "\t",
      backspace: "\x7f",
      ctrlC: "\x03",
      ctrlD: "\x04",
      arrowUp: "\x1b[A",
      arrowDown: "\x1b[B",
      arrowLeft: "\x1b[D",
      arrowRight: "\x1b[C",
    };
    const wait = async (milliseconds: number) => {
      let remaining = milliseconds;
      while (remaining > 0) {
        if (macroCancelRef.current) throw new Error("cancelled");
        const slice = Math.min(remaining, 50);
        await new Promise<void>((resolve) => window.setTimeout(resolve, slice));
        remaining -= slice;
      }
    };

    macroCancelRef.current = false;
    setMacrosOpen(false);
    setRecordedMacroDraft(null);
    setActiveView("terminal");
    const runState = { title: record.title, step: 0, total: record.actions.length, targets: targetLabels };
    macroRunRef.current = runState;
    setMacroRun(runState);
    try {
      for (const [index, action] of record.actions.entries()) {
        if (macroCancelRef.current) throw new Error("cancelled");
        if (record.approval === "eachAction") {
          const actionDescription = action.kind === "executeCommand"
            ? t("execute a saved command (review its text in the editor)")
            : action.kind === "sendText"
              ? t("send a saved text payload")
              : action.kind === "sendKey"
                ? t("send the {key} key", { key: action.key })
                : action.kind === "wait"
                  ? t("wait {n} ms", { n: action.milliseconds })
                  : action.kind === "openSession"
                    ? t("open a saved session")
                    : t("switch workspace");
          if (!await confirmAction(t("Approve macro action {index}/{count}: {actionDescription}?\n\nNo action will run if you cancel.", { index: index + 1, count: record.actions.length, actionDescription }))) {
            throw new Error("approval declined");
          }
        }
        if (macroCancelRef.current) throw new Error("cancelled");
        const nextRunState = { title: record.title, step: index + 1, total: record.actions.length, targets: targetLabels };
        macroRunRef.current = nextRunState;
        setMacroRun(nextRunState);
        if (action.kind === "sendText") await writeToExplicitTargets(targetBindings, action.text);
        if (action.kind === "executeCommand") await writeToExplicitTargets(targetBindings, `${action.command}\r`);
        if (action.kind === "sendKey") await writeToExplicitTargets(targetBindings, keyData[action.key]);
        if (action.kind === "wait") await wait(action.milliseconds);
        if (action.kind === "switchWorkspace") {
          if (!terminalTabsRef.current.some((terminal) => terminal.id === action.workspaceId)) throw new Error(t("The terminal is gone."));
          showTerminalTab(action.workspaceId);
        }
        if (action.kind === "openSession") {
          const session = savedSessions.find((item) => item.id === action.sessionId);
          if (!session) throw new Error(t("The saved session is gone."));
          await connectSavedSession(session);
          await wait(100);
        }
      }
      macroRunRef.current = null;
      setMacroRun(null);
      setSessionNotice(tn(targetLabels.length, "Macro “{title}” completed on {n} terminal.", "Macro “{title}” completed on {n} terminals.", { title: record.title }));
      setConnectionError(null);
    } catch (error) {
      macroRunRef.current = null;
      setMacroRun(null);
      if (macroCancelRef.current || String(error).includes("cancelled")) {
        setSessionNotice(t("Macro “{title}” cancelled before completion. Earlier actions may have run; check the targets before retrying.", { title: record.title }));
        setConnectionError(null);
      } else if (String(error).includes("approval declined")) {
        setSessionNotice(t("Macro “{title}” stopped before the next unapproved action.", { title: record.title }));
        setConnectionError(null);
      } else {
        setConnectionError(t("Macro “{title}” stopped: {error}. Earlier actions or other targets may have received input; check before retrying.", { title: record.title, error: String(error) }));
      }
    }
  }, [guardOf, connectSavedSession, savedSessions, showTerminalTab, writeToExplicitTargets]);

  const cancelMacro = useCallback(() => {
    if (!macroRun) return;
    macroCancelRef.current = true;
    setSessionNotice(t("Cancellation requested for macro “{title}”.", { title: macroRun.title }));
  }, [macroRun]);

  const lastRemoteDirectory = useRef<{ sessionId: string; path: string } | null>(null);
  const loadRemoteDirectory = useCallback(async (path: string) => {
    if (!remoteSessionId || remoteSessionIdRef.current !== remoteSessionId) return;
    const requestId = ++remoteDirectoryRequestRef.current;
    const sessionId = remoteSessionId;
    lastRemoteDirectory.current = { sessionId, path };
    const isCurrentRequest = () => isCurrentSessionRequest(
      requestId,
      remoteDirectoryRequestRef.current,
      sessionId,
      remoteSessionIdRef.current,
    );
    setRemoteListingSessionId(sessionId);
    setRemoteEntries([]);
    setRemotePath(path);
    setSftpStatus("loading");
    setRemoteDirectoryError(null);
    try {
      const listing = await invoke<{ folder: string; entries: FileEntry[]; protocol: TransferProtocol }>("ssh_list_directory", {
        terminalId: sessionId,
        path,
      });
      if (!isCurrentRequest()) return;
      lastRemoteDirectory.current = { sessionId, path: listing.folder };
      setRemoteEntries(listing.entries);
      setRemotePath(listing.folder);
      setWithoutSftp(listing.protocol === "scp");
      setSftpStatus("ready");
    } catch (error) {
      if (!isCurrentRequest()) return;
      setSftpStatus("error");
      setRemoteDirectoryError(String(error));
    }
  }, [remoteSessionId]);

  const navigateRemote = useCallback((path: string) => {
    void loadRemoteDirectory(path);
  }, [loadRemoteDirectory]);

  const pinRemoteFileConnection = useCallback((sessionId: string) => {
    // Native SSH IDs survive reconnect; pin the generation before any file approval.
    const workspace = terminalTabsRef.current.find((terminal) => (terminal.remoteProtocol === "ssh" || terminal.remoteProtocol === "ftp") && terminal.remoteSessionId === sessionId);
    const binding = workspace ? pinMacroTargets([workspace.id], nativeTerminalIdsRef.current, terminalGenerationsRef.current) : null;
    return () => {
      if (binding && macroTargetsStillBound(binding, nativeTerminalIdsRef.current, terminalGenerationsRef.current) && binding.every(({ workspaceId, nativeId }) => nativeId === sessionId && terminalAuditStateRef.current.get(workspaceId) === "connected")) return true;
      setSessionNotice(t("File action stopped because its connection changed or closed. Reopen the file or action after reconnecting."));
      return false;
    };
  }, []);

  const openRemoteTextFile = useCallback(async (entry: FileEntry, encoding: RemoteTextDocument["encoding"]) => {
    if (!remoteSessionId || !entry.isRegular || editingRemoteFile) return;
    const sessionId = remoteSessionId;
    const stillConnected = pinRemoteFileConnection(sessionId);
    if (!stillConnected()) return;
    const requestId = ++remoteFileOpenRequestRef.current;
    const requestIsCurrent = () => isCurrentSessionRequest(
      requestId, remoteFileOpenRequestRef.current, sessionId, remoteSessionIdRef.current,
    );
    try {
      const document = await invoke<RemoteTextDocument>("ssh_open_remote_text_file", {
        terminalId: sessionId,
        path: entry.path,
        encoding,
      });
      if (!requestIsCurrent() || !stillConnected()) return;
      // Register the editor with the native quit path before exposing its input.
      await invoke("remote_editor_set_open", { open: true });
      if (!requestIsCurrent() || !stillConnected()) {
        await invoke("remote_editor_set_open", { open: false });
        return;
      }
      setEditingRemoteFile({ sessionId, document, stillConnected });
      setConnectionError(null);
    } catch (error) {
      if (!requestIsCurrent()) return;
      setConnectionError(t("Remote file could not be opened: {error}", { error: String(error) }));
    }
  }, [editingRemoteFile, pinRemoteFileConnection, remoteSessionId]);

  const closeRemoteEditor = useCallback(async () => {
    await invoke("remote_editor_set_open", { open: false });
    setEditingRemoteFile(null);
    setRemoteEditorQuitBlocked(false);
  }, []);

  const reloadRemoteTextFile = useCallback(async (dirty: boolean) => {
    if (!editingRemoteFile) throw new Error(t("Reopen the file before reloading."));
    const reloaded = await reloadRemoteEditorDocument({
      dirty,
      confirmDiscard: () => confirmAction(t("Reload this file from the server? Unsaved local changes will be discarded only if the read succeeds.")),
      stillConnected: editingRemoteFile.stillConnected,
      read: () => invoke<RemoteTextDocument>("ssh_open_remote_text_file", {
        terminalId: editingRemoteFile.sessionId,
        path: editingRemoteFile.document.path,
        encoding: editingRemoteFile.document.encoding,
      }),
    });
    if (!reloaded) return null;
    setEditingRemoteFile((current) => current === editingRemoteFile ? { ...current, document: reloaded } : current);
    setSessionNotice(t("Reloaded {path}.", { path: reloaded.path }));
    return reloaded;
  }, [editingRemoteFile]);

  const saveRemoteTextFile = useCallback(async (content: string, encoding: RemoteTextDocument["encoding"]) => {
    if (!editingRemoteFile) return;
    if (!editingRemoteFile.stillConnected()) throw new Error(t("The SSH connection changed or closed. Reopen the file before saving."));
    const sessionId = editingRemoteFile.sessionId;
    if (!await confirmServerRisk(t("{path} is replaced on the server.", { path: editingRemoteFile.document.path }), t("Save"), sessionId)) throw new Error(t("The file was not saved."));
    const saved = await invoke<RemoteTextDocument>("ssh_save_remote_text_file", {
      terminalId: sessionId,
      path: editingRemoteFile.document.path,
      expectedRevision: editingRemoteFile.document.revision,
      content,
      encoding,
    });
    setEditingRemoteFile((current) => current === editingRemoteFile ? { ...current, document: saved } : current);
    setSessionNotice(remoteEditorSaveNotice(saved.path, saved.backupCleanupFailed));
    if (remoteSessionIdRef.current === sessionId) {
      setConnectionError(null);
      void loadRemoteDirectory(remotePath);
    }
  }, [confirmServerRisk, editingRemoteFile, loadRemoteDirectory, remotePath]);

  const saveRemoteTextFileAs = useCallback(async (path: string, content: string, encoding: RemoteTextDocument["encoding"], overwrite: boolean) => {
    if (!editingRemoteFile) return;
    if (!editingRemoteFile.stillConnected()) throw new Error(t("The SSH connection changed or closed. Reopen the file before saving."));
    const sessionId = editingRemoteFile.sessionId;
    if (overwrite && !await confirmServerRisk(t("{path} is replaced on the server.", { path }), t("Save"), sessionId)) throw new Error(t("The file was not saved."));
    const saved = await invoke<RemoteTextDocument>("ssh_save_remote_text_file_as", {
      terminalId: sessionId,
      path,
      content,
      encoding,
      overwrite,
    });
    setEditingRemoteFile((current) => current === editingRemoteFile ? { ...current, document: saved } : current);
    setSessionNotice(remoteEditorSaveNotice(saved.path, saved.backupCleanupFailed));
    if (remoteSessionIdRef.current === sessionId) {
      setConnectionError(null);
      void loadRemoteDirectory(remotePath);
    }
  }, [confirmServerRisk, editingRemoteFile, loadRemoteDirectory, remotePath]);

  const reloadRemoteDirectory = useCallback(() => loadRemoteDirectory(remotePath), [loadRemoteDirectory, remotePath]);
  const fileActions = useFileActions({
    sessionId: remoteSessionId,
    sessionIdRef: remoteSessionIdRef,
    path: remotePath,
    entries: remoteEntries,
    ready: remoteListingSessionId === remoteSessionId && sftpStatus === "ready",
    settings: settings.files,
    pin: pinRemoteFileConnection,
    reload: reloadRemoteDirectory,
    report: setConnectionError,
    notify: setSessionNotice,
    confirmRisk: confirmServerRisk,
  });
  const { upload: startUpload, download: startDownload } = fileActions;
  const ownEditor = useOwnEditor({ editor: settings.files.editor, report: setConnectionError, notify: setSessionNotice, confirmRisk: confirmServerRisk });
  const dragOut = useDragOut({ sessionId: remoteSessionId, report: setConnectionError, notify: setSessionNotice });
  const goToTerminalFolder = useTerminalFolder({
    sessionId: remoteSessionId,
    terminalOf: activeTerminalInstance,
    ready: remoteFilesVisible && terminalStatus === "connected" && remoteListingSessionId === remoteSessionId && sftpStatus === "ready",
    follow: filesFollowTerminal,
    path: remotePath,
    navigate: navigateRemote,
    notify: setSessionNotice,
  });
  const changeTwoPanels = useCallback((on: boolean) => {
    setTwoPanels(on);
    writeUiPref("twoPanels", on ? "1" : "0");
    if (on) setActiveView("files");
  }, []);

  useEffect(() => {
    if (!IS_TAURI || !remoteFilesVisible || terminalStatus !== "connected") {
      setLocalDropActive(false);
      return;
    }

    let disposed = false;
    let unlistenDragDrop: (() => void) | undefined;
    let dragged: FileEntry[] | null = null;
    void getCurrentWebview().onDragDropEvent((event: TauriEvent<DragDropEvent>) => {
      if (disposed) return;
      if (event.payload.type === "leave") {
        setLocalDropActive(false);
        return;
      }
      const bounds = sftpDockRef.current?.getBoundingClientRect();
      const inside = activeView === "files" || !!bounds && dropHitsPanel(event.payload.position, bounds, window.devicePixelRatio, navigator.platform.includes("Win"));
      const local = document.querySelector('[aria-label="Files on this computer"]')?.getBoundingClientRect();
      const onThisComputer = !!local && dropHitsPanel(event.payload.position, local, window.devicePixelRatio, navigator.platform.includes("Win"));
      if (event.payload.type !== "over") dragged = ownDrop(event.payload.paths);
      if (event.payload.type === "drop") {
        setLocalDropActive(false);
        if (!inside) return;
        if (!event.payload.paths.some((path) => path.trim())) return;
        const folder = readUiPref("localFolder");
        if (dragged && onThisComputer && folder) void startDownload(dragged, "sftp", { folder });
        if (dragged || onThisComputer) return;
        void startUpload("sftp", "files", event.payload.paths);
      } else {
        setLocalDropActive(inside && !dragged && !onThisComputer);
      }
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlistenDragDrop = unlisten;
    }).catch((error) => {
      if (!disposed) setConnectionError(t("Native file drop is unavailable: {error}", { error: String(error) }));
    });

    return () => {
      disposed = true;
      setLocalDropActive(false);
      unlistenDragDrop?.();
    };
  }, [activeView, remoteFilesVisible, startDownload, startUpload, terminalStatus]);

  const cancelTransfer = useCallback(async (transferId: string) => {
    try {
      await invoke("ssh_cancel_transfer", { transferId });
    } catch (error) {
      setConnectionError(String(error));
    }
  }, []);

  const resolveNetworkHost = useCallback(async () => {
    const host = networkHost.trim();
    const timeoutMs = Number(networkTimeout);
    if (!host) {
      setNetworkError(t("Enter an explicit hostname or IP address."));
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError(t("Timeout must be an integer between 50 and 60000 milliseconds."));
      setNetworkStatus("error");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError(t("Network diagnostics require the desktop runtime."));
      setNetworkStatus("error");
      return;
    }
    setNetworkStatus("running");
    setNetworkError(null);
    try {
      const addresses = await invoke<string[]>("network_resolve_host", { request: { host, timeoutMs } });
      setNetworkAddresses(addresses);
      setNetworkStatus("ready");
    } catch (error) {
      setNetworkAddresses([]);
      setNetworkError(String(error));
      setNetworkStatus("error");
    }
  }, [networkHost, networkTimeout]);

  const checkNetworkTcp = useCallback(async () => {
    const host = networkHost.trim();
    const port = Number(networkPort);
    const timeoutMs = Number(networkTimeout);
    if (!host) {
      setNetworkError(t("Enter an explicit hostname or IP address."));
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      setNetworkError(t("Port must be an integer between 1 and 65535."));
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError(t("Timeout must be an integer between 50 and 60000 milliseconds."));
      setNetworkStatus("error");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError(t("Network diagnostics require the desktop runtime."));
      setNetworkStatus("error");
      return;
    }
    setNetworkStatus("running");
    setNetworkError(null);
    try {
      const result = await invoke<TcpCheckResult>("network_check_tcp", { request: { host, port, timeoutMs } });
      setNetworkResult(result);
      setNetworkStatus("ready");
    } catch (error) {
      setNetworkResult(null);
      setNetworkError(String(error));
      setNetworkStatus("error");
    }
  }, [networkHost, networkPort, networkTimeout]);

  const inspectNetworkHostKey = useCallback(async () => {
    const host = networkHost.trim();
    const port = Number(networkPort);
    const timeoutMs = Number(networkTimeout);
    if (!host) {
      setNetworkError(t("Enter an explicit hostname or IP address."));
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      setNetworkError(t("Port must be an integer between 1 and 65535."));
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError(t("Timeout must be an integer between 50 and 60000 milliseconds."));
      setNetworkStatus("error");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError(t("SSH fingerprint inspection requires the desktop runtime."));
      setNetworkStatus("error");
      return;
    }
    setNetworkStatus("running");
    setNetworkFingerprint(null);
    setNetworkError(null);
    try {
      const result = await invoke<SshHostKeyInspection>("ssh_inspect_host_key", { request: { host, port, timeoutMs } });
      setNetworkFingerprint(result);
      setNetworkStatus("ready");
    } catch (error) {
      setNetworkFingerprint(null);
      setNetworkStatus("error");
      setNetworkError(String(error));
    }
  }, [networkHost, networkPort, networkTimeout]);

  const cancelNetworkDiagnosticId = useCallback(async (operationId: string) => {
    try {
      await invoke("network_diagnostic_cancel", { operationId });
    } catch (error) {
      setNetworkError(t("Diagnostic cancellation failed: {error}", { error: String(error) }));
    }
  }, []);

  const startNetworkPing = useCallback(async () => {
    const host = networkHost.trim();
    const timeoutMs = Number(networkTimeout);
    if (!host) {
      setNetworkError(t("Enter an explicit hostname or IP address."));
      setNetworkDiagnosticStatus("failed");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError(t("Timeout must be an integer between 50 and 60000 milliseconds."));
      setNetworkDiagnosticStatus("failed");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError(t("Network diagnostics require the desktop runtime."));
      setNetworkDiagnosticStatus("failed");
      return;
    }
    const run = networkDiagnosticRunRef.current;
    const pending = beginNetworkDiagnostic(run);
    if (!pending) return;
    if (pending.cancelId) await invoke("network_diagnostic_cancel", { operationId: pending.cancelId }).catch(() => undefined);
    if (run.generation !== pending.generation) return;
    setNetworkDiagnosticKind("ping");
    setNetworkDiagnosticStatus("running");
    setNetworkPingResult(null);
    setNetworkError(null);
    try {
      const response = await invoke<{ operationId: string }>("network_ping_start", { request: { host, timeoutMs } });
      if (acceptNetworkDiagnosticResponse(run, pending.generation, response.operationId)) {
        const cancelId = takePendingNetworkDiagnosticCancel(run);
        if (cancelId) void cancelNetworkDiagnosticId(cancelId);
      }
    } catch (error) {
      if (failNetworkDiagnosticStart(run, pending.generation)) {
        setNetworkDiagnosticStatus("failed");
        setNetworkError(String(error));
      }
    }
  }, [cancelNetworkDiagnosticId, networkHost, networkTimeout]);

  const startNetworkTraceroute = useCallback(async () => {
    const host = networkHost.trim();
    const timeoutMs = Number(networkTimeout);
    const maxHops = Number(networkTraceMaxHops);
    if (!host) {
      setNetworkError(t("Enter an explicit hostname or IP address."));
      setNetworkDiagnosticStatus("failed");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000 || !Number.isInteger(maxHops) || maxHops < 1 || maxHops > 32) {
      setNetworkError(t("Timeout must be 50–60000 ms and max hops must be between 1 and 32."));
      setNetworkDiagnosticStatus("failed");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError(t("Network diagnostics require the desktop runtime."));
      setNetworkDiagnosticStatus("failed");
      return;
    }
    const run = networkDiagnosticRunRef.current;
    const pending = beginNetworkDiagnostic(run);
    if (!pending) return;
    if (pending.cancelId) await invoke("network_diagnostic_cancel", { operationId: pending.cancelId }).catch(() => undefined);
    if (run.generation !== pending.generation) return;
    setNetworkDiagnosticKind("traceroute");
    setNetworkDiagnosticStatus("running");
    setNetworkTracerouteResult(null);
    setNetworkError(null);
    try {
      const response = await invoke<{ operationId: string }>("network_traceroute_start", { request: { host, timeoutMs, maxHops } });
      if (acceptNetworkDiagnosticResponse(run, pending.generation, response.operationId)) {
        const cancelId = takePendingNetworkDiagnosticCancel(run);
        if (cancelId) void cancelNetworkDiagnosticId(cancelId);
      }
    } catch (error) {
      if (failNetworkDiagnosticStart(run, pending.generation)) {
        setNetworkDiagnosticStatus("failed");
        setNetworkError(String(error));
      }
    }
  }, [cancelNetworkDiagnosticId, networkHost, networkTimeout, networkTraceMaxHops]);

  const cancelNetworkDiagnostic = useCallback(async () => {
    if (!IS_TAURI) return;
    const operationId = requestNetworkDiagnosticCancel(networkDiagnosticRunRef.current);
    if (operationId) await cancelNetworkDiagnosticId(operationId);
  }, [cancelNetworkDiagnosticId]);

  const startNetworkScan = useCallback(async () => {
    const host = networkHost.trim();
    const startPort = Number(networkScanStart);
    const endPort = Number(networkScanEnd);
    const concurrency = Number(networkScanConcurrency);
    const timeoutMs = Number(networkTimeout);
    if (!host) {
      setNetworkError(t("Enter an explicit hostname or IP address."));
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(startPort) || !Number.isInteger(endPort) || startPort < 1 || endPort < startPort || endPort > 65_535 || endPort - startPort + 1 > 4_096) {
      setNetworkError(t("Port range must be explicit, valid, and no larger than 4096 ports."));
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 128) {
      setNetworkError(t("Concurrency must be an integer between 1 and 128."));
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError(t("Timeout must be an integer between 50 and 60000 milliseconds."));
      setNetworkStatus("error");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError(t("Network diagnostics require the desktop runtime."));
      setNetworkStatus("error");
      return;
    }
    networkScanIdRef.current = null;
    setNetworkScanId(null);
    setNetworkScanResults([]);
    setNetworkScanScanned(0);
    setNetworkScanTotal(endPort - startPort + 1);
    setNetworkScanStatus("running");
    setNetworkError(null);
    try {
      const response = await invoke<{ scanId: string }>("network_scan_start", {
        request: { host, startPort, endPort, concurrency, timeoutMs },
      });
      if (!networkScanIdRef.current) {
        networkScanIdRef.current = response.scanId;
        setNetworkScanId(response.scanId);
      }
    } catch (error) {
      networkScanIdRef.current = null;
      setNetworkScanId(null);
      setNetworkScanStatus("failed");
      setNetworkError(String(error));
    }
  }, [networkHost, networkScanConcurrency, networkScanEnd, networkScanStart, networkTimeout]);

  const cancelNetworkScan = useCallback(async () => {
    const scanId = networkScanIdRef.current ?? networkScanId;
    if (!scanId || !IS_TAURI) return;
    try {
      await invoke("network_scan_cancel", { scanId });
    } catch (error) {
      setNetworkError(t("Scan cancellation failed: {error}", { error: String(error) }));
    }
  }, [networkScanId]);

  useEffect(() => {
    if (!IS_TAURI) return;
    let disposed = false;
    void invoke<{ version: string }>("app_snapshot").then(({ version }) => {
      if (!disposed) setAppVersion(version);
    }).catch(() => undefined);
    return () => { disposed = true; };
  }, []);

  useEffect(() => {
    if (!IS_TAURI) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<NetworkScanEvent>("network://scan", (event) => {
      const payload = event.payload;
      if (networkScanIdRef.current && payload.scanId !== networkScanIdRef.current) return;
      if (!networkScanIdRef.current) {
        networkScanIdRef.current = payload.scanId;
        setNetworkScanId(payload.scanId);
      }
      setNetworkScanScanned(payload.scanned);
      setNetworkScanTotal(payload.total);
      if (payload.result) {
        setNetworkScanResults((current) => current.some((result) => result.port === payload.result?.port) ? current : [...current, payload.result!].sort((a, b) => a.port - b.port));
      }
      if (payload.state === "running") setNetworkScanStatus("running");
      if (payload.state === "completed") setNetworkScanStatus("completed");
      if (payload.state === "cancelled") setNetworkScanStatus("cancelled");
      if (payload.state === "failed") {
        setNetworkScanStatus("failed");
        setNetworkError(payload.error ?? t("Network scan failed."));
      }
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => {
      if (!disposed) {
        setNetworkScanStatus("failed");
        setNetworkError(t("Network scan updates are unavailable: {error}", { error: String(error) }));
      }
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!IS_TAURI) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<NetworkDiagnosticEvent>("network://diagnostic", (event) => {
      const payload = event.payload;
      if (!acceptNetworkDiagnosticEvent(networkDiagnosticRunRef.current, payload.operationId, payload.state !== "running")) return;
      if (payload.state === "running") {
        const cancelId = takePendingNetworkDiagnosticCancel(networkDiagnosticRunRef.current);
        if (cancelId) void cancelNetworkDiagnosticId(cancelId);
      }
      setNetworkDiagnosticKind(payload.kind);
      setNetworkDiagnosticStatus(payload.state);
      if (payload.ping) setNetworkPingResult(payload.ping);
      if (payload.traceroute) setNetworkTracerouteResult(payload.traceroute);
      if (payload.state === "failed") setNetworkError(payload.error ?? t("Network diagnostic failed."));
      if (payload.state === "cancelled") setNetworkError(null);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => {
      if (!disposed) {
        setNetworkDiagnosticStatus("failed");
        setNetworkError(t("Network diagnostic updates are unavailable: {error}", { error: String(error) }));
      }
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [cancelNetworkDiagnosticId]);

  useEffect(() => {
    refreshSavedSessions();
  }, [refreshSavedSessions]);

  useEffect(() => {
    refreshSettings();
  }, [refreshSettings]);

  useEffect(() => {
    refreshPortableVaultStatus();
  }, [refreshPortableVaultStatus]);

  useEffect(() => {
    refreshSnippets();
  }, [refreshSnippets]);

  useEffect(() => {
    refreshMacros();
  }, [refreshMacros]);

  useEffect(() => {
    refreshAudit();
  }, [refreshAudit]);

  useEffect(() => {
    if (!remoteFilesVisible || terminalStatus !== "connected") return;
    const previous = lastRemoteDirectory.current;
    void loadRemoteDirectory(previous?.sessionId === remoteSessionId ? previous.path : ".");
  }, [loadRemoteDirectory, remoteFilesVisible, remoteSessionId, terminalStatus]);

  useEffect(() => {
    if (!IS_TAURI) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<"close-remote-editor" | "closing" | "ask">("app://shutdown", ({ payload }) => {
      if (payload === "ask") {
        void askBeforeClosing(undefined, true).then((agreed) => { if (agreed) void invoke("app_quit"); });
        return;
      }
      rememberTabs();
      if (payload === "close-remote-editor") {
        setRemoteEditorQuitBlocked(true);
        return;
      }
      macroCancelRef.current = true;
      setBroadcast(null);
      macroRecordingRef.current = null;
      setMacroRecording(null);
      setClosing(true);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => {
      if (!disposed) setConnectionError(t("Shutdown status updates are unavailable: {error}", { error: String(error) }));
    });
    return () => { disposed = true; unlisten?.(); };
  }, [askBeforeClosing, rememberTabs, setBroadcast]);

  useEffect(() => {
    if (!IS_TAURI) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<SshTransferEvent>("sftp://transfer", (event) => {
      const payload = event.payload;
      const previousState = transferAuditStateRef.current.get(payload.transferId);
      transferAuditStateRef.current.set(payload.transferId, payload.state);
      if (transferAuditStateRef.current.size > 256) {
        const oldest = transferAuditStateRef.current.keys().next().value;
        if (oldest) transferAuditStateRef.current.delete(oldest);
      }
      if (previousState !== payload.state && payload.state === "completed") recordAudit("transferCompleted", payload.protocol.toUpperCase());
      if (previousState !== payload.state && payload.state === "failed") recordAudit("transferFailed", payload.protocol.toUpperCase());
      setTransfers((current) => {
        const next = current.filter((transfer) => transfer.transferId !== payload.transferId);
        return retainOperationHistory([...next, payload], (transfer) => ["completed", "cancelled", "failed"].includes(transfer.state), 40);
      });
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => {
      if (!disposed) setConnectionError(t("Transfer updates are unavailable: {error}", { error: String(error) }));
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [recordAudit]);

  useEffect(() => {
    if (!IS_TAURI) return;
    // Reloading the page would drop every terminal. The shell still gets the key.
    const blockReloadKeys = (event: KeyboardEvent) => {
      if (event.key === "F5" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r")) event.preventDefault();
    };
    const blockReloadMenu = (event: MouseEvent) => {
      if (!isEditableKeyboardTarget(event.target) || (event.target as HTMLElement).closest(".xterm")) event.preventDefault();
    };
    window.addEventListener("keydown", blockReloadKeys);
    window.addEventListener("contextmenu", blockReloadMenu);
    return () => {
      window.removeEventListener("keydown", blockReloadKeys);
      window.removeEventListener("contextmenu", blockReloadMenu);
    };
  }, []);

  useEffect(() => {
    if (closing) return;
    // Capture emergency keys before xterm and modal inputs stop propagation.
    const inTerminal = (event: KeyboardEvent) => event.target instanceof HTMLElement && Boolean(event.target.closest(".xterm"));
    const inDesktop = (event: KeyboardEvent) => event.target instanceof HTMLElement && event.target.matches(".desktop-typing");
    const isEmergency = (event: KeyboardEvent) => event.key === "Escape" || matchesShortcut(event, settings.keyboard.emergencyBroadcastDisable);
    const onEmergencyKeyDown = (event: KeyboardEvent) => {
      const zoomModifier = usesMacShortcuts() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (zoomModifier && !event.altKey && !inDesktop(event)) {
        const zoomAction = event.key === "=" || event.key === "+" ? "increase" : event.key === "-" ? "decrease" : event.key === "0" ? "reset" : null;
        if (zoomAction) {
          event.preventDefault();
          event.stopPropagation();
          // In a terminal these keys change its text, as before; everywhere else the whole interface.
          if (inTerminal(event)) adjustTerminalFontSize(zoomAction);
          else adjustInterfaceSize(zoomAction);
          return;
        }
      }
      if (!isEmergency(event) && !broadcastOpen && !editingRemoteFile && !document.querySelector("dialog[open]")
          && inTerminal(event)
          && (matchesShortcut(event, settings.keyboard.nextTab) || matchesShortcut(event, settings.keyboard.previousTab))) {
        event.preventDefault();
        event.stopPropagation();
        cycleTerminal(matchesShortcut(event, settings.keyboard.nextTab) ? 1 : -1);
        return;
      }
      // xterm stops PageUp/PageDown for scrolling, so tab moves are caught here too.
      if ((matchesShortcut(event, "Ctrl+Shift+PageUp") || matchesShortcut(event, "Ctrl+Shift+PageDown")) && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        event.stopPropagation();
        moveTerminal(selectedTerminalId, event.key === "PageUp" ? -1 : 1);
        return;
      }
      if (!isEmergency(event)) return;
      const activeExecution = broadcastTargetsRef.current || macroRunRef.current || macroRecordingRef.current || broadcastOpen;
      if (broadcastOpen) closeBroadcastSettings();
      if (terminalSearchOpen) closeTerminalSearch();
      setPaletteOpen(false);
      if (macroRunRef.current) {
        macroCancelRef.current = true;
        cancelMacro();
      }
      if (macroRecordingRef.current) stopMacroRecording();
      if (broadcastTargetsRef.current) {
        stopBroadcast();
        requestTerminalFocus(activeTerminalId);
      }
      if (activeExecution) {
        // Escape must retain the browser's default modal cancellation. With no
        // active execution, let it reach the local shell/editor normally.
        if (event.key !== "Escape") event.preventDefault();
        event.stopPropagation();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEmergency(event) || broadcastOpen) return;
      if (editingRemoteFile || document.querySelector("dialog[open]")) {
        if (matchesShortcut(event, settings.keyboard.closeTab)) event.preventDefault();
        return;
      }
      const terminalTarget = inTerminal(event);
      const captured = terminalTarget || inDesktop(event);
      const matches = (shortcut: string) => matchesTerminalShortcut(event, shortcut) || (!captured && matchesShortcut(event, shortcut));
      if (isEditableKeyboardTarget(event.target) && !captured) return;
      const mac = usesMacShortcuts();
      if (terminalTarget && !mac && matchesShortcut(event, "Ctrl+Shift+C")) {
        event.preventDefault();
        if (terminalInstancesRef.current.get(selectedTerminalId)?.terminal.hasSelection()) void copyTerminalSelection();
        return;
      }
      if (!mac && matchesShortcut(event, fullScreenShortcut())) {
        event.preventDefault();
        event.stopPropagation();
        toggleFullScreen();
        return;
      }
      if (matchesShortcut(event, TWO_PANELS_SHORTCUT)) {
        event.preventDefault();
        event.stopPropagation();
        if (hasSshSession || isFtp) changeTwoPanels(!(twoPanels && activeView === "files"));
        else setSessionNotice(t("The file manager needs an open SSH session."));
        return;
      }
      if (matchesShortcut(event, "Mod+Shift+R")) {
        event.preventDefault();
        void renameTerminal(selectedTerminalId);
        return;
      }
      if (matchesShortcut(event, WHERE_SHORTCUT)) {
        event.preventDefault();
        if (selectedTerminalId) setWhereOpen(true);
        return;
      }
      if (matchesShortcut(event, "Mod+Shift+H")) {
        event.preventDefault();
        if (terminalInstancesRef.current.has(selectedTerminalId)) setHistoryOpen(true);
        return;
      }
      if (matchesShortcut(event, "Mod+Shift+D")) {
        event.preventDefault();
        stopBroadcast();
        setBroadcastOpen(true);
        return;
      }
      const tabNumber = /^Digit([1-9])$/.exec(event.code)?.[1];
      if (tabNumber && !event.shiftKey && !event.metaKey && (mac ? event.ctrlKey && !event.altKey : event.altKey && !event.ctrlKey)) {
        event.preventDefault();
        const tab = terminalTabs[Number(tabNumber) - 1];
        if (tab) showTerminalTab(tab.id);
        return;
      }
      if (terminalLayout.kind === "split" && !broadcastTargetsRef.current && activeView === "terminal") {
        if (event.key.startsWith("Arrow")) {
          const arrow = event.key as ArrowDirection;
          if (matchesShortcut(event, `${mac ? "Mod+Alt" : "Alt"}+${arrow}`)) {
            event.preventDefault();
            const next = neighborPane(terminalLayout, selectedTerminalId, arrow);
            if (next) {
              setActiveTerminalId(next);
              terminalInstancesRef.current.get(next)?.terminal.focus();
            }
            return;
          }
          if (mac ? event.metaKey && event.ctrlKey && !event.altKey && !event.shiftKey : matchesShortcut(event, `Alt+Shift+${arrow}`)) {
            event.preventDefault();
            setTerminalLayout((current) => resizePane(current, selectedTerminalId, arrow));
            return;
          }
        }
        if (matchesShortcut(event, "Mod+Shift+X")) {
          event.preventDefault();
          setTerminalLayout((current) => swapWithNextPane(current, selectedTerminalId));
          window.requestAnimationFrame(() => requestTerminalFocus(selectedTerminalId));
          return;
        }
      }
      if (matchesShortcut(event, "Mod+Shift+Enter")) {
        event.preventDefault();
        setFocusMode((current) => !current);
        return;
      }
      if (matchesShortcut(event, "Mod+Shift+T")) {
        event.preventDefault();
        reopenClosedTerminal();
        return;
      }
      if (matches(settings.keyboard.newTerminal)) {
        event.preventDefault();
        startNewTerminal();
      }
      if (matches(settings.keyboard.closeTab)) {
        event.preventDefault();
        void requestClose([selectedTerminalId]);
      }
      if (matches(settings.keyboard.nextTab)) {
        event.preventDefault();
        cycleTerminal(1);
      }
      if (matches(settings.keyboard.previousTab)) {
        event.preventDefault();
        cycleTerminal(-1);
      }
      if (matches(settings.keyboard.quickConnect)) {
        event.preventDefault();
        setQuickConnect({});
      }
      if (matches(settings.keyboard.commandPalette)) {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
      if (matches(settings.keyboard.openMacros)) {
        event.preventDefault();
        setMacrosOpen(true);
      }
      if (matches(settings.keyboard.toggleSidebar)) {
        event.preventDefault();
        setSidebarOpen((open) => !open);
      }
      if (matches(settings.keyboard.splitRight)) {
        event.preventDefault();
        openSplit("right");
      }
      if (matches(settings.keyboard.splitDown)) {
        event.preventDefault();
        openSplit("down");
      }
      if (matches(settings.keyboard.focusPane)) {
        event.preventDefault();
        focusPane();
      }
      if (matches(settings.keyboard.searchTerminal)) {
        event.preventDefault();
        setTerminalSearchOpen(true);
        document.querySelector<HTMLInputElement>(".terminal-search-bar input")?.focus();
      }
      if (matches(settings.keyboard.searchSessions)) {
        event.preventDefault();
        setFocusMode(false);
        setSidebarOpen(true);
        window.requestAnimationFrame(() => {
          sessionSearchRef.current?.focus();
          sessionSearchRef.current?.select();
        });
        return;
      }
    };
    // xterm swallows the keys it knows, so inside a terminal the app looks first.
    const onTerminalKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(inTerminal(event) || inDesktop(event))) return;
      onKeyDown(event);
      if (event.defaultPrevented) event.stopPropagation();
    };
    const onPageKeyDown = (event: KeyboardEvent) => {
      if (!inTerminal(event) && !inDesktop(event)) onKeyDown(event);
    };
    window.addEventListener("keydown", onEmergencyKeyDown, true);
    window.addEventListener("keydown", onTerminalKeyDown, true);
    window.addEventListener("keydown", onPageKeyDown);
    return () => {
      window.removeEventListener("keydown", onEmergencyKeyDown, true);
      window.removeEventListener("keydown", onTerminalKeyDown, true);
      window.removeEventListener("keydown", onPageKeyDown);
    };
  }, [setTerminalLayout, changeTwoPanels, hasSshSession, isFtp, twoPanels, activeTerminalId, activeView, adjustInterfaceSize, adjustTerminalFontSize, broadcastOpen, cancelMacro, closeBroadcastSettings, closeTerminalSearch, closing, copyTerminalSelection, cycleTerminal, editingRemoteFile, focusPane, macroRecording, macroRun, moveTerminal, openSplit, renameTerminal, reopenClosedTerminal, requestClose, requestTerminalFocus, selectedTerminalId, settings.keyboard, showTerminalTab, startNewTerminal, stopBroadcast, stopMacroRecording, terminalLayout, terminalSearchOpen, terminalTabs]);

  const rowFolder = (row: SessionListItem) => normalizeFolder(row.folder, "Unfiled");
  const remoteFolders = useMemo(() => folderTree(sessionRows.filter((row) => row.type !== "LOCAL").map((row) => normalizeFolder(row.folder, "Unfiled")), createdFolders, folderOrder), [createdFolders, folderOrder, sessionRows]);
  const siblingIds = (row: SessionListItem) => orderSessions(sessionRows.filter((other) => row.type === "LOCAL" ? other.type === "LOCAL" : other.type !== "LOCAL" && rowFolder(other) === rowFolder(row)), sessionOrder).flatMap(({ id }) => id ?? []);

  const moveSessions = async (ids: string[], folder: string) => {
    // "Unfiled" is how the list shows sessions that have no folder.
    await invoke("session_edit_many", { edit: { ids, folder: folder === "Unfiled" ? "" : folder } });
  };

  const moveSessionTo = async (id: string, folder: string) => {
    try {
      await moveSessions([id], folder);
      refreshSavedSessions();
      return true;
    } catch (error) {
      setConnectionError(t("The session could not be moved: {error}", { error: String(error) }));
      return false;
    }
  };

  const dropSession = async (id: string, drop: SessionDrop) => {
    const row = sessionRows.find((item) => item.id === id);
    if (!row) return;
    if (drop.kind === "folder") {
      if (rowFolder(row) !== drop.path) await moveSessionTo(id, drop.path);
      return;
    }
    const target = sessionRows.find((item) => item.id === drop.id);
    if (!target || (row.type !== "LOCAL" && rowFolder(row) !== rowFolder(target) && !await moveSessionTo(id, rowFolder(target)))) return;
    setSessionOrder((order) => placeSession(order, siblingIds(target), id, drop.id, drop.after));
  };

  const askFolder = async (question: string, initial = ""): Promise<string | null> => {
    const name = await promptText(question, initial);
    return name === null ? null : normalizeFolder(name, "") || null;
  };

  const createFolder = async (parent?: string) => {
    const name = await askFolder(parent ? t("Name of the new folder inside “{parent}”", { parent }) : t("Name of the new folder"));
    if (!name) return;
    const path = parent ? `${parent}/${name}` : name;
    setCreatedFolders((current) => current.includes(path) ? current : [...current, path]);
    if (parent) setCollapsedFolders((current) => new Set([...current].filter((folder) => !inFolder(parent, folder))));
  };

  /** Gives every folder and session below `from` its new place. A deleted folder takes its environment and icon along. */
  const relocateFolder = async (from: string, place: (folder: string) => string, keepMarks = true) => {
    const groups = new Map<string, string[]>();
    for (const row of sessionRows) {
      if (row.type === "LOCAL" || !row.id || !inFolder(rowFolder(row), from)) continue;
      const to = place(rowFolder(row));
      groups.set(to, [...(groups.get(to) ?? []), row.id]);
    }
    try {
      for (const [folder, ids] of groups) await moveSessions(ids, folder);
      const renamed = (folders: Iterable<string>) => [...new Set([...folders].map((folder) => inFolder(folder, from) ? place(folder) : folder).filter(Boolean))];
      const marks = settingsRef.current.folderMarks;
      if (marks && Object.keys(marks).some((folder) => inFolder(folder, from))) await saveSettingsPart({ folderMarks: movedMarks(marks, from, keepMarks ? place : () => "") });
      setCreatedFolders(renamed);
      setFolderOrder(renamed);
      setCollapsedFolders((current) => new Set(renamed(current)));
      const pinned = renamed(pinnedGroups);
      writeUiPref("pinnedGroups", JSON.stringify(pinned));
      setPinnedGroups(pinned);
    } catch (error) {
      setConnectionError(t("The folder could not be changed completely: {error}", { error: String(error) }));
    } finally {
      refreshSavedSessions();
    }
  };

  const dropFolder = async (from: string, drop: FolderDrop) => {
    if (drop.kind === "reorder") {
      const targetParent = folderParent(drop.target);
      const fromParent = folderParent(from);
      const siblingsAt = (parent: string | null) =>
        remoteFolders.filter((folder) => folderParent(folder.path) === parent).map((folder) => folder.path);
      if (targetParent === fromParent) {
        const siblings = siblingsAt(targetParent);
        setFolderOrder((order) => placeSession(order, siblings, from, drop.target, drop.after));
        return;
      }
      const next = folderDropPath(from, targetParent);
      if (!next) return;
      if (remoteFolders.some((folder) => folder.path === next) && !await confirmAction(t("“{next}” already exists. Move everything from “{path}” into it?", { next, path: from }))) return;
      await relocateFolder(from, (folder) => movedFolder(folder, from, next));
      if (targetParent) setCollapsedFolders((current) => new Set([...current].filter((folder) => !inFolder(targetParent, folder))));
      const siblings = [...siblingsAt(targetParent).filter((path) => path !== next), next];
      setFolderOrder((order) => placeSession(order, siblings, next, drop.target, drop.after));
      return;
    }
    const target = drop.kind === "folder" ? drop.path : null;
    const next = folderDropPath(from, target);
    if (!next) return;
    if (remoteFolders.some((folder) => folder.path === next) && !await confirmAction(t("“{next}” already exists. Move everything from “{path}” into it?", { next, path: from }))) return;
    await relocateFolder(from, (folder) => movedFolder(folder, from, next));
    if (target) setCollapsedFolders((current) => new Set([...current].filter((folder) => !inFolder(target, folder))));
  };

  const renameFolder = async (path: string) => {
    const next = await askFolder(t("New folder name. Use / to put it inside another folder."), path);
    if (!next || next === path) return;
    if (inFolder(next, path)) {
      setConnectionError(t("A folder cannot be moved inside itself."));
      return;
    }
    if (remoteFolders.some((folder) => folder.path === next) && !await confirmAction(t("“{next}” already exists. Move everything from “{path}” into it?", { next, path }))) return;
    await relocateFolder(path, (folder) => movedFolder(folder, path, next));
  };

  const deleteFolder = async (path: string) => {
    const parent = path.split("/").slice(0, -1).join("/");
    const total = remoteFolders.find((folder) => folder.path === path)?.total ?? 0;
    if (total > 0 && !await confirmAction(tn(total, "Delete the folder “{path}”? Its {n} session will move to “{parent}”.", "Delete the folder “{path}”? Its {n} sessions will move to “{parent}”.", { path, parent: parent || t("Unfiled") }))) return;
    if (!await confirmGuarded(folderValue(settings.folderMarks, path, "environment"), t("The folder “{path}” is deleted. Its sessions lose this mark unless “{parent}” has it too.", { path, parent: parent || t("Unfiled") }), t("Delete"))) return;
    await relocateFolder(path, () => parent, false);
  };

  const chooseConfigFile = async () => {
    const file = await promptText(t("SSH config file whose hosts appear in the list. MobaRust reads it and never changes it."), sshConfigPath || "~/.ssh/config");
    if (!file?.trim()) return;
    await chooseSshConfig(file.trim()).catch((error) => setConnectionError(t("The SSH config could not be read: {error}", { error: String(error) })));
  };

  const treeMenuItems = (menu: TreeMenu): MenuItem[] => {
    if (menu.kind === "root") return [
      { label: t("New session…"), onSelect: () => setQuickConnect({}) },
      { label: t("New folder…"), onSelect: () => void createFolder() },
      { label: t("Edit several sessions…"), disabled: savedSessions.length === 0, onSelect: () => setBatchEditorOpen(true) },
      { label: t("Open several sessions…"), disabled: savedSessions.length === 0 || groupRunning, onSelect: () => setGroupPickScope({ path: null }) },
    ];
    if (menu.kind === "folder" && menu.path === CONFIG_GROUP) return [
      { label: t("Choose another file…"), onSelect: () => void chooseConfigFile() },
      { label: t("Hide this group"), onSelect: () => void chooseSshConfig("") },
    ];
    if (menu.kind === "folder") {
      const { path } = menu;
      const rows = sessionRows.filter((row) => row.type !== "LOCAL" && rowFolder(row) === path).flatMap(({ id }) => id ?? []);
      const sshCount = sessionRows.filter((row) => row.type === "SSH" && inFolder(rowFolder(row), path)).length;
      return [
        { label: t("Open all ({sshCount})", { sshCount }), disabled: sshCount === 0 || groupRunning, onSelect: () => void openSessionGroup(path) },
        { label: t("Choose what to open…"), disabled: sshCount === 0 || groupRunning, onSelect: () => setGroupPickScope({ path, ids: savedSessions.filter((session) => session.protocol === "SSH" && inFolder(normalizeFolder(session.folder, "Unfiled"), path)).map(({ id }) => id) }) },
        { label: t("Run a command on these…"), disabled: sshCount === 0, onSelect: () => setRunOnHosts(savedSessions.filter((session) => session.protocol === "SSH" && inFolder(normalizeFolder(session.folder, "Unfiled"), path)).map((session) => session.id)) },
        { label: t("New session here…"), onSelect: () => setQuickConnect({ folder: path === "Unfiled" ? undefined : path }) },
        ...(path === "Unfiled" ? [] : [{ label: t("New folder inside…"), onSelect: () => void createFolder(path) }]),
        { label: t("Environment and icon…"), onSelect: () => setMarkedFolder(path) },
        { label: t("Rename or move folder…"), onSelect: () => void renameFolder(path) },
        { label: t("Sort by name"), disabled: !rows.some((id) => sessionOrder.includes(id)), onSelect: () => setSessionOrder((order) => order.filter((id) => !rows.includes(id))) },
        ...(path === "Unfiled" ? [] : [{ label: t("Delete folder…"), onSelect: () => void deleteFolder(path) }]),
      ];
    }
    const { id } = menu;
    const row = sessionRows.find((item) => item.id === id);
    const session = savedSessions.find((item) => item.id === id);
    const opening = (target: SavedSession): MenuItem[] => openTabOf(id)
      ? [{ label: t("Show its tab"), onSelect: () => void openSavedSession(target) }, { label: t("Open another"), hint: t("middle click"), onSelect: () => void openAnother(target) }]
      : [{ label: target.protocol === "LOCAL" ? t("Open") : t("Connect"), onSelect: () => void openSavedSession(target) }];
    const hosted = configSessions.find((item) => item.id === id);
    if (hosted) return [
      ...opening(hosted),
      { label: t("Save as a session"), separated: true, disabled: savedSessions.some((item) => item.id === id), onSelect: () => void invoke("session_save", { session: hosted }).then(() => { refreshSavedSessions(); setSessionNotice(t("Saved {name}. It no longer follows the SSH config.", { name: hosted.name })); }, (error) => setConnectionError(t("The session could not be saved: {error}", { error: String(error) }))) },
    ];
    if (!row || !session) return [];
    if (menu.kind === "move") return [
      { label: t("New folder…"), onSelect: () => void askFolder(t("Name of the new folder")).then((folder) => { if (folder) void moveSessionTo(id, folder); }) },
      ...remoteFolders.map(({ path }) => ({ label: path, disabled: path === rowFolder(row), onSelect: () => void moveSessionTo(id, path) })),
    ];
    const siblings = siblingIds(row);
    const place = siblings.indexOf(id);
    const swap = (offset: 1 | -1) => ({
      disabled: recentOnly || !siblings[place + offset],
      onSelect: () => setSessionOrder((order) => placeSession(order, siblings, id, siblings[place + offset], offset > 0)),
    });
    const credentialId = session.auth.kind === "password" ? session.auth.credentialRef.trim() : "";
    return [
      ...opening(session),
      { label: t("Edit…"), onSelect: () => setEditingSession(session) },
      ...(credentialId ? [{ label: t("Show password"), onSelect: () => void showSavedPassword(credentialId).catch((error) => setConnectionError(t("The password could not be shown: {error}", { error: String(error) }))) }] : []),
      { label: t("Duplicate…"), onSelect: () => void duplicateSavedSession(session).catch((error) => setConnectionError(t("The session could not be copied: {error}", { error: String(error) }))) },
      ...(row.type === "LOCAL" ? [] : [{ label: t("Move to folder…"), onSelect: () => setTreeMenu({ ...menu, kind: "move" as const }) }]),
      { label: t("Move up"), ...swap(-1) },
      { label: t("Move down"), ...swap(1) },
      { label: row.favorite ? t("Remove from favorites") : t("Add to favorites"), onSelect: () => void toggleFavorite(row) },
      { label: t("Delete…"), onSelect: () => void deleteSavedSession(session) },
    ];
  };

  const openTreeMenu = (event: ReactMouseEvent<HTMLElement>) => {
    if (!(event.target instanceof Element)) return;
    event.preventDefault();
    const id = event.target.closest<HTMLElement>("[data-session-id]")?.dataset.sessionId;
    const path = event.target.closest<HTMLElement>("[data-folder]")?.dataset.folder;
    // The keyboard menu key reports no position, so open beside the focused row.
    const bounds = event.target.getBoundingClientRect();
    const position = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: bounds.left + 20, y: bounds.bottom };
    setTreeMenu(id ? { ...position, kind: "session", id } : path ? { ...position, kind: "folder", path } : { ...position, kind: "root" });
  };

  // Typing stays instant: the list catches up with the deferred query.
  const deferredSearch = useDeferredValue(search);
  // Only a fuzzy search needs the best match first; the others keep the folders and their order.
  const rankedSearch = deferredSearch.trim().length > 0 && searchModes.includes("fuzzy");
  const filteredSessions = useMemo(() => {
    const base = sessionRows.filter((session) => (!favoritesOnly || session.favorite) && (!recentOnly || session.lastUsedAt != null));
    const found = filterAndRankByFuzzyFields(base, deferredSearch, (session) => ({
      exact: [session.name, session.detail, session.folder, session.type, ...session.tags],
      fuzzy: [session.name, ...detailSearchSegments(session.detail), session.folder, session.type, ...session.tags],
    }), { modes: searchModes, matchCase: searchMatchCase });
    if (rankedSearch) return found;
    const matching = inListOrder(base, found);
    return recentOnly ? matching.sort((first, second) => (second.lastUsedAt ?? 0) - (first.lastUsedAt ?? 0)) : orderSessions(matching, sessionOrder);
  }, [deferredSearch, favoritesOnly, rankedSearch, recentOnly, searchMatchCase, searchModes, sessionOrder, sessionRows]);
  const configRows = useMemo(() => {
    if (favoritesOnly || recentOnly) return [];
    const rows = configSessions.map(toSessionListItem);
    const found = filterAndRankByFuzzyFields(rows, deferredSearch, (row) => ({
      exact: [row.name, row.detail],
      fuzzy: [row.name, ...detailSearchSegments(row.detail)],
    }), { modes: searchModes, matchCase: searchMatchCase });
    return rankedSearch ? found : inListOrder(rows, found);
  }, [configSessions, deferredSearch, favoritesOnly, rankedSearch, recentOnly, searchMatchCase, searchModes]);
  // A string, so that the list is only built again when another session opens or closes.
  const openKey = terminalTabs.filter((tab) => tab.status !== "closed" && tab.status !== "error").flatMap((tab) => tab.savedId ?? tab.profileId ?? []).sort().join(" ");
  const openCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of openKey.split(" ").filter(Boolean)) counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  }, [openKey]);
  const shownFolders = search || favoritesOnly || recentOnly ? NO_FOLDERS : createdFolders;
  const localSessionCount = filteredSessions.filter((session) => session.type === "LOCAL").length;
  const remoteSessionCount = filteredSessions.filter((session) => session.type !== "LOCAL").length;
  // The session tree can hold thousands of imported rows: rebuild it only when its data changes, not on every app render.
  const sessionActionsRef = useRef({ openSavedSession, openAnother, startNewTerminal, deleteSavedSession, toggleFavorite, openSessionGroup });
  useEffect(() => {
    sessionActionsRef.current = { openSavedSession, openAnother, startNewTerminal, deleteSavedSession, toggleFavorite, openSessionGroup };
  });
  const groupRunning = Boolean(groupRun?.running);
  const activeSavedId = activeTerminal?.savedId ?? activeTerminal?.profileId;
  const folderMarks = settings.folderMarks;
  const sessionTree = useMemo(() => {
    const saved = new Map(savedSessions.map((session) => [session.id, session]));
    const rowOf = (row: SessionListItem) => {
      const session = saved.get(row.id ?? "");
      const actions = sessionActionsRef;
      return <SessionRow key={row.id ?? row.name} {...row} active={row.id === activeSavedId} accent={sessionAccents.get(row.id ?? "")} icon={iconOf(session, folderMarks)} environment={environmentOf(session, folderMarks)} open={openCounts.get(row.id ?? "") ?? 0}
        onSelect={() => { if (session) void actions.current.openSavedSession(session); else actions.current.startNewTerminal(); }}
        onOpenAnother={session && (() => void actions.current.openAnother(session))}
        onEdit={session && (() => setEditingSession(session))}
        onDelete={session && (() => void actions.current.deleteSavedSession(session))}
        onToggleFavorite={() => void actions.current.toggleFavorite(row)} />;
    };
    return <>
            {localSessionCount > 0 && <div className="folder-heading"><ChevronDown size={13} /> {t("Local terminals")} <span>{localSessionCount}</span></div>}
            {filteredSessions.filter((session) => session.type === "LOCAL").map(rowOf)}
            {(remoteSessionCount > 0 || shownFolders.length > 0) && <div className="folder-heading muted-folder"><ChevronDown size={13} /> {t("Servers")} <span>{remoteSessionCount}</span></div>}
            {(() => {
              const remoteRows = filteredSessions.filter((session) => session.type === "SSH" || session.type === "FTP" || session.type === "WEB" || session.type === "TELNET" || session.type === "SERIAL" || session.type === "RDP" || session.type === "VNC");
              if (rankedSearch) {
                const items: VirtualItem[] = remoteRows.map((session) => ({ key: `session:${session.id ?? session.name}`, height: SESSION_ITEM_HEIGHT, depth: 0, node: rowOf(session) }));
                for (const row of configRows) {
                  const session = configSessions.find(({ id }) => id === row.id)!;
                  items.push({ key: `config:${row.id}`, height: SESSION_ITEM_HEIGHT, depth: 0, node: <SessionRow {...row} active={row.id === activeSavedId} open={openCounts.get(row.id ?? "") ?? 0} onSelect={() => void sessionActionsRef.current.openSavedSession(session)} onOpenAnother={() => void sessionActionsRef.current.openAnother(session)} /> });
                }
                return <VirtualRows items={items} />;
              }
              const grouped = new Map(groupSessionsByFolder(remoteRows).map(([folder, sessions]) => [normalizeFolder(folder, "Unfiled"), sessions] as const));
              const nodes = folderTree(remoteRows.map((session) => normalizeFolder(session.folder, "Unfiled")), shownFolders, folderOrder);
              const sshIdsByFolder = sshSessionIdsByFolder(remoteRows);
              const folded = search ? new Set<string>() : collapsedFolders;
              const hidden = (path: string) => [...folded].some((collapsed) => path !== collapsed && inFolder(path, collapsed));
              const items: VirtualItem[] = [];
              for (const node of nodes) {
                if (hidden(node.path)) continue;
                const collapsed = folded.has(node.path);
                const sessions = collapsed ? [] : grouped.get(node.path) ?? [];
                const ids = sshIdsByFolder.get(node.path) ?? [];
                const sshCount = ids.length;
                items.push({ key: `folder:${node.path}`, height: FOLDER_ITEM_HEIGHT, depth: node.depth, node: (
                <div className="folder-heading nested-folder" data-folder={node.path} style={{ "--folder-hue": groupHue(node.path) } as CSSProperties}>
                  <button type="button" className="folder-toggle" aria-expanded={!collapsed} title={node.path} onClick={() => setCollapsedFolders((current) => { const next = new Set(current); if (next.has(node.path)) next.delete(node.path); else next.add(node.path); return next; })}>
                    {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}{folderValue(folderMarks, node.path, "icon") ? <SessionIcon name={folderValue(folderMarks, node.path, "icon")!} size={13} /> : <Folder size={12} />} <span className="folder-name">{node.path === "Unfiled" ? t("Unfiled") : node.name}</span>
                  </button>
                  {folderMarks?.[node.path]?.environment?.label && <EnvironmentLabel short environment={folderMarks[node.path].environment!} />}
                  {sshCount > 0 && <button type="button" className="folder-open-all" aria-label={t("Open all {sshCount} SSH sessions in {path}", { sshCount, path: node.path })} title={tn(sshCount, "Open all {n} SSH session ({limit} at a time)", "Open all {n} SSH sessions ({limit} at a time)", { limit: GROUP_OPEN_CONCURRENCY })} disabled={groupRunning} onClick={() => void sessionActionsRef.current.openSessionGroup(node.path)}><Play size={11} /></button>}
                  {sshCount > 1 && <button type="button" className="folder-open-all" aria-label={t("Choose sessions to open in {path}", { path: node.path })} title={t("Choose sessions to open")} disabled={groupRunning} onClick={() => setGroupPickScope({ path: node.path, ids })}><ListChecks size={11} /></button>}
                  <button type="button" className={`folder-open-all folder-pin ${pinnedGroups.includes(node.path) ? "selected" : ""}`} aria-pressed={pinnedGroups.includes(node.path)} aria-label={t("{what} group {path}", { what: pinnedGroups.includes(node.path) ? t("Unpin") : t("Pin"), path: node.path })} title={pinnedGroups.includes(node.path) ? t("Unpin group") : t("Pin group to the top")} onClick={() => togglePinnedGroup(node.path)}><Star size={11} fill={pinnedGroups.includes(node.path) ? "currentColor" : "none"} /></button>
                  <span>{node.total}</span>
                </div>) });
                for (const session of sessions) items.push({ key: `session:${session.id ?? session.name}`, height: SESSION_ITEM_HEIGHT, depth: node.depth, node: rowOf(session) });
              }
              if (configRows.length > 0) {
                const collapsed = folded.has(CONFIG_GROUP);
                items.push({ key: "ssh-config", height: FOLDER_ITEM_HEIGHT, depth: 0, node: (
                  <div className="folder-heading nested-folder" data-folder={CONFIG_GROUP}>
                    <button type="button" className="folder-toggle" aria-expanded={!collapsed} title={t("Hosts of {sshConfigPath}. They follow the file and are not saved.", { sshConfigPath })} onClick={() => setCollapsedFolders((current) => { const next = new Set(current); if (!next.delete(CONFIG_GROUP)) next.add(CONFIG_GROUP); return next; })}>
                      {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}<FileText size={12} /> <span className="folder-name">{t("SSH config")}</span>
                    </button>
                    <span>{configRows.length}</span>
                  </div>) });
                if (!collapsed) for (const row of configRows) {
                  const session = configSessions.find(({ id }) => id === row.id)!;
                  items.push({ key: `config:${row.id}`, height: SESSION_ITEM_HEIGHT, depth: 0, node: <SessionRow {...row} active={row.id === activeSavedId} open={openCounts.get(row.id ?? "") ?? 0} onSelect={() => void sessionActionsRef.current.openSavedSession(session)} onOpenAnother={() => void sessionActionsRef.current.openAnother(session)} /> });
                }
              }
              const pinned = pinnedGroups.filter((path) => nodes.some((node) => node.path === path));
              return <>
                {pinned.length > 0 && <div className="pinned-groups" aria-label={t("Pinned groups")}>{pinned.map((path) => {
                  const ids = sshIdsByFolder.get(path) ?? [];
                  const count = ids.length;
                  return <div key={path} className="pinned-group" style={{ "--folder-hue": groupHue(path) } as CSSProperties}>
                    <Star size={11} fill="currentColor" aria-hidden="true" /><span className="pinned-group-name" title={path}>{path}</span>
                    {count > 0 && <button type="button" className="folder-open-all" aria-label={t("Open all {count} SSH sessions in pinned group {path}", { count, path })} title={t("Open all {count} ({limit} at a time)", { count, limit: GROUP_OPEN_CONCURRENCY })} disabled={groupRunning} onClick={() => void sessionActionsRef.current.openSessionGroup(path)}><Play size={11} /></button>}
                    {count > 1 && <button type="button" className="folder-open-all" aria-label={t("Choose sessions to open in pinned group {path}", { path })} title={t("Choose sessions to open")} disabled={groupRunning} onClick={() => setGroupPickScope({ path, ids })}><ListChecks size={11} /></button>}
                    <span className="pinned-group-count">{count}</span>
                  </div>;
                })}</div>}
                <VirtualRows items={items} />
              </>;
            })()}
    </>;
  }, [activeSavedId, collapsedFolders, configRows, configSessions, filteredSessions, folderMarks, folderOrder, groupRunning, localSessionCount, openCounts, pinnedGroups, remoteSessionCount, savedSessions, rankedSearch, search, sessionAccents, shownFolders, sshConfigPath, togglePinnedGroup]);
  const activeTransferCount = transfers.filter((transfer) => !["completed", "cancelled", "failed"].includes(transfer.state)).length;
  const tunnelTab = activeTerminal?.remoteProtocol === "ssh" && remoteSessionId ? { terminalId: remoteSessionId, label: activeTerminal.label, connected: terminalStatus === "connected", session: savedSessions.find(({ id }) => id === activeTerminal.savedId) } : null;
  // The proxy of a web page belongs to its tab.
  const activeTunnelCount = tunnels.events.filter((event) => isOpen(event) && !event.tunnelId.startsWith("web-")).length;
  const sshTerminals = terminalTabs.flatMap(({ id, label, remoteProtocol: protocol, remoteSessionId: sessionId, savedId, status, pinnedLabel, unsaved }): MonitoredTerminal[] => protocol === "ssh" && sessionId ? [{ id, label: savedSessions.find((session) => session.id === savedId)?.name ?? (!pinnedLabel && unsaved?.kind === "ssh" ? `${unsaved.request.username}@${unsaved.request.host}` : label), sessionId, connected: status === "connected" }] : []);
  const isDesktopTab = !hasTerminal(remoteProtocol);
  const listingMatches = remoteListingSessionId === remoteSessionId;
  const visibleSftpStatus = terminalStatus !== "connected" ? "idle" : listingMatches ? sftpStatus : "loading";
  const remoteFiles = remoteFilesVisible && <RemoteFilesView
    key={remoteSessionId}
    docked={sftpDockVisible}
    twoPanels={twoPanels}
    server={remoteHost ?? t("Server")}
    withoutSftp={withoutSftp}
    ftp={isFtp ? activeTerminal?.reopen?.kind === "ftp" && activeTerminal.reopen.request.security === "none" ? "plain" : "encrypted" : undefined}
    followsTerminal={filesFollowTerminal}
    onFollowTerminal={(follow) => { setFilesFollowTerminal(follow); writeUiPref("filesFollowTerminal", follow ? "1" : "0"); }}
    onTerminalFolder={() => void goToTerminalFolder()}
    onOpenTerminal={openTerminalIn}
    onTwoPanels={changeTwoPanels}
    entries={visibleSftpStatus === "ready" ? remoteEntries : []}
    path={listingMatches ? remotePath : "."}
    status={visibleSftpStatus}
    error={(!sftpDockVisible ? connectionError : null) ?? (visibleSftpStatus === "error" ? remoteDirectoryError : null)}
    localDropActive={visibleSftpStatus === "ready" && localDropActive}
    transfers={transfers.filter((transfer) => transfer.terminalId === remoteSessionId)}
    onSwitchView={() => setActiveView(sftpDockVisible ? "files" : "terminal")}
    onNavigate={navigateRemote}
    onDownload={fileActions.download}
    onUpload={fileActions.upload}
    onCreateDirectory={fileActions.createDirectory}
    onRename={fileActions.rename}
    onDelete={fileActions.remove}
    onMove={fileActions.move}
    onSetPermissions={fileActions.setPermissions}
    onCopyPath={fileActions.copyPaths}
    onEdit={openRemoteTextFile}
    ownEdits={<OwnEdits edits={ownEditor.edits.filter((edit) => edit.sessionId === remoteSessionId)} onUpload={(local) => void ownEditor.upload(local)} onAlways={ownEditor.setAlways} onFinish={(local) => void ownEditor.finish(local)} />}
    ownEditorFirst={settings.files.ownEditorFirst}
    onOwnEditor={(entry) => { if (remoteSessionId) void ownEditor.open(remoteSessionId, entry); }}
    onDragOut={(entries) => void dragOut(entries)}
    onCancelTransfer={cancelTransfer}
    onRetryTransfer={fileActions.retry}
  />;

  const pasteClipboard = (id: string) => {
    requestTerminalFocus(id);
    void handleTerminalPaste(id, nativeTerminalIdsRef.current.get(id) ?? null, readClipboardText, settings.general.confirmMultilinePaste);
  };

  const openAdministratorShell = async () => {
    if (!await confirmAction(t("Windows asks for permission, then PowerShell opens in its own window. Everything typed there runs with full rights on this computer."), t("Open PowerShell as administrator?"), t("Open"))) return;
    await invoke("terminal_open_administrator").catch((error) => setConnectionError(t("The administrator window did not open: {error}", { error: String(error) })));
  };
  const lookOfTab = (tab: WorkspaceTerminal) => {
    const options = tab.reopen?.kind === "ssh" ? tab.reopen.request.ssh : undefined;
    const environment = environmentOfTab(tab);
    const color = sessionAccentOptions[(tab.color as SessionAccent | undefined) ?? "default"]?.hue;
    return {
      hue: color ?? hueOf(environment) ?? sessionAccentOptions[sessionAccents.get(tab.savedId ?? tab.profileId ?? "") ?? "default"].hue ?? tab.hue,
      notes: sshNotes(options),
      meta: tab.cold ? t("waiting") : tab.status !== "connected" ? STATE_WORDS[tab.status] : tab.remoteProtocol === "ssh" ? allowsOldAlgorithms(options) ? t("weak") : null : tab.remoteProtocol ?? localShellLabel(tab.localTarget) ?? t("local"),
      environment,
      splitWith: neighborsOf(tabLayouts, tab.id).flatMap((id) => terminalTabs.find((other) => other.id === id)?.label ?? []),
    };
  };
  const recentSessions = savedSessions.filter((session) => session.last_used_at).sort((first, second) => (second.last_used_at ?? 0) - (first.last_used_at ?? 0)).slice(0, 8).map((session) => ({ label: session.name, run: () => void openAnother(session) }));
  const openNewTab = () => {
    if (tabOptions.plus === "connection") return setQuickConnect({});
    const session = tabOptions.plus === "same" && savedSessions.find(({ id }) => id === (activeTerminal?.savedId ?? activeTerminal?.profileId));
    if (session) return void openAnother(session);
    startNewTerminal(tabOptions.plus === "same" && activeTerminal && !activeTerminal.remoteProtocol ? activeTerminal.localTarget : undefined);
  };
  /** Why a pane beside the broadcast targets gets nothing. */
  const leftOutBecause = (tab: WorkspaceTerminal) => {
    const environment = environmentOfTab(tab);
    const ready = tab.status === "connected" && hasTerminal(tab.remoteProtocol);
    const why = tab.remoteProtocol === "ftp" ? t("files only") : tab.remoteProtocol === "web" ? t("web page") : !hasTerminal(tab.remoteProtocol) ? t("remote desktop") : !ready ? t("not connected") : environment?.guarded ? environment.label : t("not chosen");
    return { reason: t("Does not receive: {why}", { why }), canAdd: ready && !broadcastPaused };
  };
  const setTabColor = (id: string, color: string | undefined) => setTerminalTabs((tabs) => tabs.map((tab) => tab.id === id ? { ...tab, color } : tab));
  const tabMenuItems = (id: string, inTerminal?: boolean, choose?: "beside" | "color"): MenuItem[] => {
    const terminal = terminalTabs.find((item) => item.id === id);
    const neighbors = neighborsOf(tabLayouts, id);
    if (choose === "beside") return terminalTabs.filter((tab) => tab.id !== id && !neighbors.includes(tab.id)).map((tab) => ({ id: tab.id, label: tab.label, hint: tab.remoteHost ?? undefined, onSelect: () => putBeside(id, tab.id) }));
    if (choose === "color") return Object.entries(sessionAccentOptions).map(([color, { label }]) => ({ label: color === "default" ? t("As the session") : label, checked: (terminal?.color ?? "default") === color, onSelect: () => setTabColor(id, color === "default" ? undefined : color) }));
    const instance = terminalInstancesRef.current.get(id);
    return [
      ...(inTerminal ? [
        { label: t("Copy"), hint: clipboardShortcut("C"), disabled: !instance?.terminal.hasSelection(), onSelect: () => void copyTerminalSelection() },
        { label: t("Paste"), hint: clipboardShortcut("V"), onSelect: () => pasteClipboard(id) },
        { label: t("Command history…"), hint: formatShortcut("Mod+Shift+H"), onSelect: () => setHistoryOpen(true) },
      ] : []),
      { label: t("Close tab"), hint: formatShortcut(settings.keyboard.closeTab), separated: true, onSelect: () => void requestClose([id]) },
      { label: t("Close other tabs"), disabled: !terminalTabs.some((tab) => tab.id !== id && !tab.pinned), onSelect: () => void requestClose(terminalTabs.filter((tab) => tab.id !== id && !tab.pinned).map((tab) => tab.id)).then((closed) => { if (closed) showTerminalTab(id); }) },
      { label: t("Reopen closed tab"), hint: formatShortcut("Mod+Shift+T"), disabled: closedTabs.length === 0, onSelect: () => reopenClosedTerminal() },
      ...(IS_TAURI && terminal?.unsaved ? [{ label: t("Save this session…"), separated: true, onSelect: () => void saveOpenTab(id) }] : []),
      { label: t("Rename tab…"), hint: formatShortcut("Mod+Shift+R"), separated: !terminal?.unsaved, onSelect: () => void renameTerminal(id) },
      ...(IS_TAURI && (instance || canDetachDesktop(terminal)) ? [{ label: (terminal?.detached || terminal?.detachedDesktop) ? t("Bring back to this window") : t("Move to its own window"), onSelect: () => toggleDetached(id) }] : []),
      { label: t("Put beside another tab…"), disabled: terminalTabs.length - neighbors.length < 2, onSelect: () => setTabMenu({ id, x: tabMenu?.x ?? 0, y: tabMenu?.y ?? 0, choose: "beside" }) },
      ...(neighbors.length > 0 ? [{ label: t("Move to its own tab"), onSelect: () => separatePane(id) }] : []),
      { label: t("Pin tab"), checked: terminal?.pinned ?? false, onSelect: () => setTerminalTabs((tabs) => pinTab(tabs, id, !terminal?.pinned)) },
      { label: t("Color of the tab…"), onSelect: () => setTabMenu({ id, x: tabMenu?.x ?? 0, y: tabMenu?.y ?? 0, choose: "color" }) },
      { label: t("Move tab left"), hint: formatShortcut("Ctrl+Shift+PageUp"), disabled: attachedTabs[0]?.id === id, onSelect: () => moveTerminal(id, -1) },
      { label: t("Move tab right"), hint: formatShortcut("Ctrl+Shift+PageDown"), disabled: attachedTabs[attachedTabs.length - 1]?.id === id, onSelect: () => moveTerminal(id, 1) },
      { label: terminal?.cold ? t("Connect") : t("Reconnect / restart"), separated: true, onSelect: () => { showTerminalTab(id); void reconnectTerminal(id); } },
      ...(terminal?.remoteProtocol === "ssh" && terminal.remoteSessionId && terminal.reopen?.kind === "ssh" ? [{ label: t("New shell on this connection"), onSelect: () => openSharedShell(id) }] : []),
      ...(IS_TAURI && instance ? terminalOutputItems(id) : []),
      { label: t("Restore tabs on next launch"), checked: restoreTabs, separated: true, onSelect: () => { setRestoreTabs(!restoreTabs); writeUiPref("restoreTabs", restoreTabs ? "0" : "1"); } },
    ];
  };

  const renderTerminalPane = useCallback((terminal: WorkspaceTerminal) => {
    const end = endOf(terminal);
    return <>{terminal.detached && <div className="terminal-detached">
      <strong>{t("{label} is in its own window", { label: terminal.label })}</strong>
      <span>{t("The session keeps running. Closing that window brings it back here.")}</span>
      <div>
        <button type="button" className="primary-button" onClick={() => detachedWindowsRef.current?.close(terminal.id)}><PanelBottom size={14} /> {t("Bring back")}</button>
        <button type="button" className="outline-button" onClick={() => detachTerminal(terminal.id)}><ExternalLink size={14} /> {t("Show window")}</button>
      </div>
    </div>}{terminal.remoteSessionId && !terminal.detached && <TransferBar terminalId={terminal.remoteSessionId} onDone={() => requestTerminalFocus(terminal.id)} />}<TerminalViewport detachedSize={terminal.detached} onZoom={adjustTerminalFontSize} label={terminal.label} theme={themeOf(terminal)} minimumContrastRatio={minimumContrastRatio} fontFamily={terminalFont} workspaceId={terminal.id} instanceKey={terminal.instanceKey} remoteSessionId={terminal.remoteSessionId} remoteProtocol={terminal.remoteProtocol} localTarget={terminal.localTarget} fontSize={settings.appearance.fontSize} scrollbackLines={settings.terminal.scrollbackLines} cursorBlink={settings.terminal.cursorBlink} behavior={behaviorOf(terminal)} onStatusChange={handleTerminalStatus} onNativeTerminalId={handleNativeTerminalId} onBeforeOutput={startSessionLog} onInput={handleTerminalInput} onTerminalPaste={handleTerminalPaste} onTerminalReady={handleTerminalReady} onTerminalDisposed={handleTerminalDisposed} onTitleChange={handleTerminalTitle} onBell={handleTerminalBell} onOutput={unseenOutput.printed} />{end && !terminal.detached && <EndedBar end={end} onReconnect={() => void reconnectTerminal(terminal.id)} onClose={() => void requestClose([terminal.id])} />}</>;
  }, [reconnectTerminal, requestClose, behaviorOf, startSessionLog, adjustTerminalFontSize, detachTerminal, requestTerminalFocus, themeOf, minimumContrastRatio, terminalFont, handleTerminalPaste, handleNativeTerminalId, handleTerminalBell, unseenOutput, handleTerminalDisposed, handleTerminalInput, handleTerminalReady, handleTerminalStatus, handleTerminalTitle, settings.appearance.fontSize, settings.terminal.cursorBlink, settings.terminal.scrollbackLines]);

  if (closing) return <main className={`app-shell shutdown-state ${lookClass(look)}`}><section role="status" aria-live="polite"><LoaderCircle className="spin" size={24} aria-hidden="true" /><h1>{t("Closing MobaRust")}</h1><p>{t("Closing local terminals and finishing SSH file cleanup before exiting.")}</p></section></main>;

  return (
    <SavedLoginsContext value={savedLogins}><main className={`app-shell ${sidebarOpen ? "" : "sidebar-collapsed"} ${focusMode ? "focus-mode" : ""} ${railOpen ? "rail-open" : ""} ${lookClass(look)}`} style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}>
      <header className="topbar">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">
            <svg className="brand-symbol" viewBox="0 0 32 32">
              <path className="brand-glyph" d="M8 8.5L15 14L8 19.5" />
              <rect className="brand-cursor" x="17" y="17.5" width="8" height="3.4" rx=".8" />
              <circle className="brand-lamp" cx="9" cy="25.5" r="1.6" /><circle className="brand-lamp" cx="13.5" cy="25.5" r="1.6" />
            </svg>
          </div>
          <div>
            <div className="brand-name">MobaRust</div>
            
          </div>
        </div>
        <QuickConnectBox onConnect={connectFromText} />
        <div className="topbar-center">
          <span className="topbar-grille" aria-hidden="true" />
          {!IS_TAURI && <span className="muted">{t("Browser preview")}</span>}
        </div>
        <div className="topbar-actions">
          <button className="topbar-command" onClick={() => startNewTerminal()} title={t("New local terminal")}><TerminalIcon size={14} /> {t("New terminal")} <kbd>{formatShortcut(settings.keyboard.newTerminal)}</kbd></button>
          <button className="topbar-command" onClick={() => setPaletteOpen(true)} title={t("Command palette")}><Command size={14} /> {t("Commands")} <kbd>{formatShortcut(settings.keyboard.commandPalette)}</kbd></button>
          <MenuButton className="topbar-command" label={t("Tools")} items={[
            { label: t("Workspaces"), onSelect: () => setWorkspacesOpen(true) },
            { label: t("Run a command on several servers…"), disabled: savedSessions.every(({ protocol }) => protocol !== "SSH"), onSelect: () => setRunOnHosts([]) },
            { label: t("Macros"), hint: formatShortcut(settings.keyboard.openMacros), onSelect: () => setMacrosOpen(true) },
            { label: t("Snippets"), onSelect: () => setSnippetsOpen(true) },
            { label: t("Credential vault"), onSelect: () => setCredentialsOpen(true) },
            { label: t("SSH keys and known hosts"), onSelect: () => setKeysOpen(true) },
            { label: t("Network diagnostics"), onSelect: () => setActiveView("diagnostics") },
            { label: t("AI tools"), onSelect: () => setAgentsOpen(true) },
            { label: t("Audit history"), onSelect: () => setActiveView("audit") },
            { label: t("Full screen"), hint: formatShortcut(fullScreenShortcut()), onSelect: toggleFullScreen },
            ...(navigator.platform.includes("Win") ? [{ label: t("PowerShell as administrator…"), onSelect: () => void openAdministratorShell() }] : []),
            { label: t("Tips"), onSelect: () => setTipsOpen(true) },
          ]}><Wrench size={14} /> {t("Tools")} <ChevronDown size={12} /></MenuButton>
          <button className="theme-toggle" aria-label={t("Switch to {what} mode", { what: colorTheme === "dark" ? t("light") : t("dark") })} title={t("Switch to {what} mode", { what: colorTheme === "dark" ? t("light") : t("dark") })} disabled={themeSaving} onClick={() => void toggleTheme()}>
            {colorTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button className="icon-button" aria-label={t("Help")} title={t("Help")} onClick={() => setHelpOpen(true)}>
            <CircleHelp size={17} strokeWidth={1.7} />
          </button>
          <button className="icon-button" aria-label={t("Settings")} title={t("Settings")} onClick={() => openSettings()}>
            <Settings2 size={17} strokeWidth={1.7} />
          </button>
        </div>
      </header>

      <div className="app-body">
        <aside className="sidebar">
          <div className="sidebar-toolbar">
            <button className="sidebar-toggle" onClick={() => setSidebarOpen(false)} aria-label={t("Collapse sidebar")}>
              <PanelLeftClose size={16} />
            </button>
            <button className="new-button" onClick={() => setQuickConnect({})}>
              <Plus size={15} strokeWidth={2.4} />
              <span>{t("New connection")}</span>
              <span className="shortcut">{formatShortcut(settings.keyboard.quickConnect)}</span>
            </button>
            {navigator.platform.includes("Win") && <button className="icon-button new-terminal-menu-button" onClick={openWslTerminalPicker} aria-label={t("New WSL terminal")} title={t("New WSL terminal")}>
              <MoreHorizontal size={15} />
            </button>}
          </div>

          <div className="search-box">
            <Search size={15} aria-hidden="true" />
            <input ref={sessionSearchRef} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("Search sessions")} aria-label={t("Search sessions")} title={t("Operators: 'substring ^prefix suffix$ !exclude")} />
            <div className="search-mode-toggles">
              {search && <button type="button" className="search-mode-button" onClick={() => { setSearch(""); sessionSearchRef.current?.focus(); }} aria-label={t("Clear search")} title={t("Clear search")}><X size={12} /></button>}
              <span className="search-options-wrap" data-modified={searchMatchCase || searchModes.some((mode) => mode !== "substring") || undefined} title={t("Search options: {mode} · {caseMode}. Operators: 'substring ^prefix suffix$ !exclude", {
                mode: searchModes.length === 0
                  ? t("Contains text")
                  : searchModes.map((mode) => mode === "word" ? t("Whole word") : mode === "substring" ? t("Contains text") : t("Fuzzy match")).join(" + "),
                caseMode: searchMatchCase ? t("Match case") : t("Ignore case"),
              })}>
                <MenuButton
                  className="search-mode-button"
                  label={t("Search options")}
                  items={[
                    { label: t("Whole word"), hint: "\\b", checked: searchModes.includes("word"), keepOpen: true, onSelect: () => toggleSearchMode("word") },
                    { label: t("Contains text"), hint: "'text", checked: searchModes.length === 0 || searchModes.includes("substring"), keepOpen: true, onSelect: () => { if (searchModes.length > 0) toggleSearchMode("substring"); } },
                    { label: t("Fuzzy match"), hint: "~", checked: searchModes.includes("fuzzy"), keepOpen: true, onSelect: () => toggleSearchMode("fuzzy") },
                    { label: t("Match case"), hint: "Aa", checked: searchMatchCase, keepOpen: true, separated: true, onSelect: () => setSearchMatchCase((on) => !on) },
                    { label: t("Reset to defaults"), separated: true, disabled: searchModes.length === 0 && !searchMatchCase, onSelect: () => { setSearchModes([]); setSearchMatchCase(false); } },
                  ]}
                ><SlidersHorizontal size={13} /></MenuButton>
              </span>
            </div>
          </div>

          <div className="session-filter" role="group" aria-label={t("Filter sessions")}>
            <button type="button" aria-pressed={!favoritesOnly && !recentOnly} onClick={() => { setFavoritesOnly(false); setRecentOnly(false); }}>{t("All")}</button>
            <button type="button" aria-pressed={favoritesOnly} onClick={() => { setFavoritesOnly(true); setRecentOnly(false); }}>{t("Favorites")}</button>
            <button type="button" aria-pressed={recentOnly} onClick={() => { setFavoritesOnly(false); setRecentOnly(true); }}>{t("Recent")}</button>
          </div>

          <div className="session-list" onContextMenu={openTreeMenu} onPointerDown={(event) => {
            if (recentOnly) return;
            startSessionDrag(event, (id, drop) => void dropSession(id, drop));
            startFolderDrag(event, (id) => {
              const row = sessionRows.find((item) => item.id === id);
              return row && row.type !== "LOCAL" ? rowFolder(row) : undefined;
            }, (from, drop) => void dropFolder(from, drop));
          }}>
            <div className="list-heading"><span>{recentOnly ? t("Recent sessions") : favoritesOnly ? t("Favorite sessions") : t("Sessions")}</span><MenuButton buttonRef={batchEditorButtonRef} className="session-menu-button" label={t("Add, import and manage sessions")} items={[
              { label: t("New session…"), onSelect: () => setQuickConnect({}) },
              { label: t("New folder…"), onSelect: () => void createFolder() },
              { label: t("Import from MobaXterm, PuTTY, SecureCRT or CSV…"), disabled: !!sessionListError, onSelect: () => setSessionImportOpen(true) },
              { label: t("Import OpenSSH config…"), disabled: !!sessionListError, onSelect: importOpenSshConfig },
              { label: t("Import MobaRust export…"), disabled: !!sessionListError, onSelect: importSessions },
              { label: t("Export sessions…"), disabled: !!sessionListError, onSelect: exportSessions },
              { label: t("Export as CSV…"), disabled: !!sessionListError || savedSessions.length === 0, onSelect: () => void exportCsv() },
              { label: sshConfigPath ? t("SSH config group: choose another file…") : t("Show the hosts of an SSH config…"), separated: true, disabled: !IS_TAURI, onSelect: () => void chooseConfigFile() },
              { label: t("Open several sessions…"), disabled: savedSessions.length === 0 || groupRunning, onSelect: () => setGroupPickScope({ path: null }) },
              { label: t("Edit several sessions…"), disabled: !IS_TAURI || !!sessionListError || savedSessions.length === 0, onSelect: () => setBatchEditorOpen(true) },
            ]}>{t("Manage")} <ChevronDown size={12} /></MenuButton></div>
            {sessionListError && <div className="connect-error" role="alert">
              <span>{sessionListError.message}</span>
              <div><button type="button" className="outline-button" onClick={refreshSavedSessions}>{t("Retry")}</button>{" "}
                {sessionListError.canRestore && <button type="button" className="outline-button" onClick={restoreSessions}>{t("Restore export")}</button>}</div>
            </div>}
            {sessionTree}
            {!sessionListError && filteredSessions.length === 0 && (search || favoritesOnly || recentOnly) && <div className="empty-search">
              <span>{t("No matching sessions")}</span>
              {search.trim().length > 0 && searchModes.length === 1 && searchModes[0] === "word" && <button type="button" className="outline-button empty-search-action" onClick={() => setSearchModes((current) => current.includes("substring") ? current : [...current, "substring"])}>{t("Search partial words")}</button>}
              {search.trim().length > 0 && searchMatchCase && <button type="button" className="outline-button empty-search-action" onClick={() => setSearchMatchCase(false)}>{t("Ignore case")}</button>}
            </div>}
            {IS_TAURI && sessionsLoadedRef.current && !sessionListError && savedSessions.every((session) => session.protocol === "LOCAL") && !search && !favoritesOnly && !recentOnly && <div className="first-run">
              <strong>{t("Add your servers")}</strong>
              <p>{t("Bring the sessions you already have, or connect to one now.")}</p>
              <button type="button" className="primary-button" onClick={() => setSessionImportOpen(true)}>{t("Import sessions")}</button>
              <button type="button" className="outline-button" onClick={importOpenSshConfig}>{t("Import OpenSSH config")}</button>
              <button type="button" className="outline-button" onClick={() => setQuickConnect({})}>{t("Connect to a server")}</button>
            </div>}
          </div>

          <div className="sidebar-resizer" role="separator" aria-orientation="vertical" aria-label={t("Resize session sidebar")} aria-valuemin={200} aria-valuemax={480} aria-valuenow={sidebarWidth} tabIndex={0}
            onPointerDown={(event) => {
              event.preventDefault();
              const startX = event.clientX;
              const startWidth = sidebarWidth;
              let latest = startWidth;
              const move = (moveEvent: PointerEvent) => { latest = clampSidebarWidth(startWidth + (moveEvent.clientX - startX) * (rightToLeft() ? -1 : 1)); setSidebarWidth(latest); };
              const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); writeUiPref("sidebarWidth", String(latest)); };
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", up);
            }}
            onDoubleClick={() => { setSidebarWidth(260); writeUiPref("sidebarWidth", "260"); }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const next = clampSidebarWidth(sidebarWidth + ((event.key === "ArrowRight") !== rightToLeft() ? 16 : -16));
              setSidebarWidth(next);
              writeUiPref("sidebarWidth", String(next));
            }} />
        </aside>

        <section className="workspace">
          {!sidebarOpen && <button className="floating-sidebar-button" onClick={() => setSidebarOpen(true)} aria-label={t("Expand sidebar")}><PanelLeftClose size={16} /></button>}
          <Messages error={quickConnect || activeView === "files" ? null : connectionError} notice={sessionNotice} onErrorClose={clearError} onNoticeClose={clearNotice}>
            <CrashNotice />
            <UpdateNotice updates={updates} onSkip={(version) => void saveSettingsPart({ updates: { ...updateSettings, skipped: version } }).catch((error) => setConnectionError(t("Settings could not be saved: {error}", { error: String(error) })))} />
          </Messages>

          <div className="workspace-grid" id="workspace-view-panel" role="tabpanel" aria-labelledby={`workspace-tab-${activeView}`} tabIndex={0}>
            <div className="main-column">
              <div className="view-tabs" role="tablist" aria-label={t("Workspace views")}>
                <button type="button" id="workspace-tab-terminal" aria-controls="workspace-view-panel" tabIndex={activeView === "terminal" ? 0 : -1} className={activeView === "terminal" ? "selected" : ""} onClick={() => setActiveView("terminal")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "terminal"}><TerminalIcon size={15} /> {t("Terminal")}</button>
                <button type="button" id="workspace-tab-files" aria-controls="workspace-view-panel" tabIndex={activeView === "files" ? 0 : -1} className={activeView === "files" ? "selected" : ""} onClick={() => setActiveView("files")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "files"}><Folder size={15} /> {t("Files")}</button>
                <button type="button" id="workspace-tab-tunnels" aria-controls="workspace-view-panel" tabIndex={activeView === "tunnels" ? 0 : -1} className={activeView === "tunnels" ? "selected" : ""} onClick={() => setActiveView("tunnels")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "tunnels"}><Network size={15} /> {t("Tunnels")}{activeTunnelCount > 0 && <span className="tab-badge">{activeTunnelCount}</span>}</button>
                {(sshTerminals.length > 0 || activeView === "monitor") && <button type="button" id="workspace-tab-monitor" aria-controls="workspace-view-panel" tabIndex={activeView === "monitor" ? 0 : -1} className={activeView === "monitor" ? "selected" : ""} onClick={() => setActiveView("monitor")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "monitor"}><Gauge size={15} /> {t("Monitor")}</button>}
                {activeView === "diagnostics" && <button type="button" id="workspace-tab-diagnostics" aria-controls="workspace-view-panel" tabIndex={activeView === "diagnostics" ? 0 : -1} className={activeView === "diagnostics" ? "selected" : ""} onClick={() => setActiveView("diagnostics")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "diagnostics"}><Activity size={15} /> {t("Diagnostics")}</button>}
                <button type="button" id="workspace-tab-transfers" aria-controls="workspace-view-panel" tabIndex={activeView === "transfers" ? 0 : -1} className={activeView === "transfers" ? "selected" : ""} onClick={() => setActiveView("transfers")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "transfers"}><ArrowDownToLine size={15} /> {t("Transfers")}{activeTransferCount > 0 && <span className="tab-badge">{activeTransferCount}</span>}</button>
                {activeView === "audit" && <button type="button" id="workspace-tab-audit" aria-controls="workspace-view-panel" tabIndex={activeView === "audit" ? 0 : -1} className={activeView === "audit" ? "selected" : ""} onClick={() => setActiveView("audit")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "audit"}><History size={15} /> {t("Audit")}</button>}
              </div>

              <section hidden={activeView !== "terminal"} className="terminal-card" aria-label={t("Terminal workspace")}>
                  <div className="terminal-toolbar">
                    <TabStrip tabs={terminalTabs} selectedId={selectedTerminalId} unseen={unseenTabs} options={tabOptions} lookOf={lookOfTab} recent={recentSessions}
                      onOptions={(options) => { setTabOptions(options); writeTabOptions(options); }} onShow={showTerminalTab} onClose={(id) => void requestClose([id])} onMenu={(id, x, y) => setTabMenu({ id, x, y })} onDrop={dropTab}
                      onNew={openNewTab} onNewShell={startExplicitShell} onNewConnection={() => setQuickConnect({})} onFocusDetached={focusDetachedWindow} onAttachDetached={attachDetachedWindow} />
                  <div className="terminal-toolbar-actions">{hasSshSession && !focusMode && !broadcastEnabled && <button type="button" className="sftp-dock-toggle" aria-label={t("Files beside terminal")} aria-pressed={sftpDockOpen} title={t("Files beside terminal")} onClick={toggleSftpDock}><FolderOpen size={14} /> {t("Files")}</button>}<button type="button" className={`terminal-broadcast-button ${broadcastEnabled ? "active" : ""}`} aria-label={t("Broadcast: type in several terminals at once")} title={t("Type in several terminals at once")} onClick={() => { stopBroadcast(); setBroadcastOpen(true); }}><Radio size={14} /> {activeBroadcastTargets ? tn(activeBroadcastTargets.length, "{n} target", "{n} targets") : t("Broadcast")}</button><button type="button" aria-label={t("Split terminal right")} title={t("Split right")} onClick={() => openSplit("right")}><PanelRight size={14} /></button><button type="button" aria-label={t("Split terminal down")} title={t("Split down")} onClick={() => openSplit("down")}><PanelBottom size={14} /></button><button type="button" aria-label={focusMode ? t("Exit focus mode") : t("Maximize terminal")} aria-pressed={focusMode} title={`${focusMode ? t("Restore layout") : t("Maximize terminal")} (${formatShortcut("Mod+Shift+Enter")})`} onClick={() => setFocusMode((current) => !current)}>{focusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button><MenuButton label={t("More terminal actions")} items={[
                    ...(IS_TAURI ? [{ label: (activeTerminal?.detached || activeTerminal?.detachedDesktop) ? t("Bring back to this window") : t("Move to its own window"), disabled: !activeTerminal || (isDesktopTab && !canDetachDesktop(activeTerminal)), onSelect: () => toggleDetached(selectedTerminalId) }] : []),
                    { label: t("Find in terminal"), hint: formatShortcut(terminalShortcut(settings.keyboard.searchTerminal)), disabled: isDesktopTab, onSelect: () => setTerminalSearchOpen(true) },
                    { label: t("Command history…"), hint: formatShortcut("Mod+Shift+H"), disabled: isDesktopTab, onSelect: () => setHistoryOpen(true) },
                    { label: t("Copy selection"), hint: clipboardShortcut("C"), disabled: isDesktopTab, onSelect: () => void copyTerminalSelection() },
                    { label: t("Paste"), hint: clipboardShortcut("V"), disabled: isDesktopTab || !activeTerminal, onSelect: () => pasteClipboard(selectedTerminalId) },
                    { label: t("Clear scrollback"), disabled: isDesktopTab, onSelect: clearTerminalScrollback },
                    ...(IS_TAURI && !isDesktopTab ? terminalOutputItems(selectedTerminalId) : []),
                    { label: macroRecording ? t("Stop macro recording") : t("Record a macro"), separated: true, disabled: isDesktopTab, onSelect: macroRecording ? stopMacroRecording : startMacroRecording },
                    { label: t("Reopen closed tab"), hint: formatShortcut("Mod+Shift+T"), disabled: closedTabs.length === 0, onSelect: reopenClosedTerminal },
                    { label: railOpen ? t("Hide session details") : t("Show session details"), onSelect: () => setRailOpen((current) => { writeUiPref("railOpen", current ? "0" : "1"); return !current; }) },
                    { label: t("Terminal settings…"), onSelect: () => openSettings("terminal") },
                  ]}><MoreHorizontal size={16} /></MenuButton></div>
                  </div>
                  {terminalSearchOpen && !isDesktopTab && <TerminalSearchBar getTerminal={selectedTerminal} terminalKey={`${selectedTerminalId} ${activeTerminal?.status}`} query={terminalSearchQuery} onQuery={setTerminalSearchQuery} onClose={closeTerminalSearch} />}
                  {macroRecording && <div className="macro-recording-banner" role="alert"><Radio size={15} /><div><strong>{t("RECORDING INPUT ·")} {macroRecording.terminalLabel}</strong><span>{t("Only terminal input is captured locally. Do not type passwords, tokens, or private keys.")}</span></div><button type="button" className="danger-button" onClick={stopMacroRecording}><Square size={13} /> {t("Stop recording")}</button></div>}
                  {activeBroadcastTargets && <div className="broadcast-banner" role="alert">
                    <ShieldAlert size={15} />
                    <div><strong>{broadcastPaused ? "BROADCAST INPUT PAUSED" : "BROADCAST INPUT ACTIVE"}</strong><span>{broadcastPaused ? t("Stop broadcast and check each terminal before enabling it again.") : t("Typing in a marked pane sends to all {count} selected", { count: activeBroadcastTargets.length })}</span></div>
                    <button type="button" className="danger-button" onClick={() => { stopBroadcast(); requestTerminalFocus(activeTerminalId); }}><Square size={13} /> {t("Stop broadcast")} <kbd>Esc</kbd></button>
                  </div>}
                  {macroRun && <div className="macro-run-banner" role="status"><LoaderCircle className="spin" size={15} /><div><strong>{t("MACRO RUNNING ·")} {macroRun.title}</strong><span>{t("Step {step}/{total} · {targets}", { step: macroRun.step, total: macroRun.total, targets: macroRun.targets.join(", ") })}</span></div><button type="button" className="danger-button" onClick={cancelMacro}><Square size={13} /> {t("Cancel macro")} <kbd>Esc</kbd></button></div>}
                  {groupRun && <div className="group-run-panel" role="status" aria-live="polite">
                    <div className="group-run-heading">
                      {groupRun.running ? <LoaderCircle className="spin" size={14} /> : <CheckCircle2 size={14} />}
                      <strong>{groupRun.folder}</strong>
                      <span>{groupRun.items.filter((item) => item.status === "connected").length}{t("/{count} connected", { count: groupRun.items.length })}{groupRun.items.some((item) => item.status === "failed") ? t(" · {count} failed", { count: groupRun.items.filter((item) => item.status === "failed").length }) : ""}{groupRun.items.some((item) => item.status === "cancelled") ? t(" · {count} cancelled", { count: groupRun.items.filter((item) => item.status === "cancelled").length }) : ""}</span>
                      <span className="terminal-status-spacer" />
                      {groupRun.running ? <button type="button" className="outline-button" onClick={() => { groupCancelRef.current = true; }}><Square size={12} /> {t("Cancel queued")}</button> : <>
                        {groupRun.items.some((item) => item.status === "failed" || item.status === "cancelled") && <button type="button" className="outline-button" onClick={() => void openSessions(groupRun.folder, groupRun.items.flatMap((item) => (item.status === "failed" || item.status === "cancelled") && groupMembersRef.current.get(item.id) || []))}><RefreshCw size={12} /> {t("Retry failed")}</button>}
                        <button type="button" className="outline-button" aria-label={t("Dismiss group progress")} onClick={() => setGroupRun(null)}><X size={12} /></button>
                      </>}
                    </div>
                    <ul>{groupRun.items.map((item) => <li key={item.id} className={`group-run-${item.status}`} title={item.error?.message}><span className={`terminal-tab-dot terminal-tab-dot-${item.status === "connected" ? "connected" : item.status === "failed" ? "error" : item.status === "connecting" ? "starting" : "closed"}`} />{item.name}{item.status !== "connected" && <small>{groupStatus(item.status)}</small>}</li>)}</ul>
                  </div>}
                  <div className="terminal-workspace-content">
                    {attachedTabs.length === 0 && (detachedTabs.length === 0 ? <div className="terminal-empty">
                      <strong>{t("No terminal open")}</strong>
                      <div>
                        <button type="button" className="primary-button" onClick={() => startNewTerminal()}><TerminalIcon size={14} /> {t("New terminal")} <kbd>{formatShortcut(settings.keyboard.newTerminal)}</kbd></button>
                        <button type="button" className="outline-button" onClick={() => setQuickConnect({})}><Network size={14} /> {t("New connection")} <kbd>{formatShortcut(settings.keyboard.quickConnect)}</kbd></button>
                        {closedTabs.length > 0 && <button type="button" className="outline-button" onClick={reopenClosedTerminal}><RefreshCw size={14} /> {t("Reopen closed tab")} <kbd>{formatShortcut("Mod+Shift+T")}</kbd></button>}
                      </div>
                    </div> : <div className="terminal-empty terminal-empty-detached">
                      <strong>{t("All open sessions are in separate windows")}</strong>
                      <p>{t("Pick one to focus or bring back, or open a new tab here.")}</p>
                      <div className="popped-empty-list">
                        {detachedTabs.map((tab) => <div key={tab.id} className="popped-empty-row">
                          <span className={`terminal-tab-dot terminal-tab-dot-${tab.status}`} />
                          <span className="popped-empty-label">{tab.label}</span>
                          <span className="popped-popover-kind">{tab.remoteProtocol?.toUpperCase() ?? t("local")}</span>
                          <button type="button" className="outline-button" onClick={() => focusDetachedWindow(tab.id)}>{t("Show window")}</button>
                          <button type="button" className="primary-button" onClick={() => attachDetachedWindow(tab.id)}>{t("Bring back")}</button>
                        </div>)}
                      </div>
                      <div>
                        <button type="button" className="outline-button" onClick={() => startNewTerminal()}><TerminalIcon size={14} /> {t("New terminal")} <kbd>{formatShortcut(settings.keyboard.newTerminal)}</kbd></button>
                        <button type="button" className="outline-button" onClick={() => setQuickConnect({})}><Network size={14} /> {t("New connection")} <kbd>{formatShortcut(settings.keyboard.quickConnect)}</kbd></button>
                      </div>
                    </div>)}
                    <div className={`terminal-frame terminal-tabs-frame ${terminalLayout.kind === "split" ? "terminal-frame-has-layout" : "terminal-frame-single"}`}><TerminalLayoutView node={terminalLayout} terminals={terminalTabs} themeOf={themeOf} broadcastTargets={activeBroadcastTargets} broadcastPaused={broadcastPaused} configuringBroadcast={broadcastOpen} renderPane={(terminal) => terminal.cold ? <ColdPane terminal={terminal} onConnect={() => connectColdTab(terminal.id)} /> : terminal.reopen?.kind === "web" ? <WebPane key={terminal.instanceKey} workspaceId={terminal.id} web={terminal.reopen.request} onOpenTunnel={tunnels.openForTab} onCloseTunnel={tunnels.stopSaved} onStatusChange={handleTerminalStatus} onTitle={handleTerminalTitle} onTrusted={(id, web) => void trustPage(id, web)} onNotice={setSessionNotice} /> : terminal.reopen?.kind === "desktop" ? (terminal.detachedDesktop ? <div className="terminal-detached"><strong>{t("{label} is in its own window", { label: terminal.label })}</strong><span>{t("The session keeps running. Closing that window brings it back here.")}</span><div><button type="button" className="primary-button" onClick={() => detachedDesktopWindowsRef.current?.close(terminal.id)}><PanelBottom size={14} /> {t("Bring back")}</button><button type="button" className="outline-button" onClick={() => detachDesktop(terminal.id)}><ExternalLink size={14} /> {t("Show window")}</button></div></div> : <DesktopPane key={terminal.instanceKey} workspaceId={terminal.id} savedId={terminal.savedId} attachSessionId={desktopAttachSessionIdsRef.current.get(terminal.id)} keepAliveRef={getDesktopKeepAliveRef(terminal.id)} request={terminal.reopen.request} options={terminal.reopen.options} sessions={savedSessions} onOpenTunnel={tunnels.openForTab} onCloseTunnel={tunnels.stopSaved} onTunnelChange={handleDesktopTunnelChange} tunnelOf={(id) => desktopTunnelsRef.current.get(id)} onStatusChange={handleTerminalStatus} onNativeTerminalId={handleNativeTerminalId} onLearned={(id, request, options) => void learnDesktop(id, request, options)} onNotice={setSessionNotice} onPopOut={() => detachDesktop(terminal.id)} />) : terminal.remoteProtocol === "ftp" && terminal.remoteSessionId ? <FtpPane workspaceId={terminal.id} sessionId={terminal.remoteSessionId} host={terminal.label} onNativeTerminalId={handleNativeTerminalId} onStatusChange={handleTerminalStatus}>{filesInTab && terminal.id === selectedTerminalId && remoteFiles}</FtpPane> : renderTerminalPane(terminal)} stripOf={(terminal) => { const environment = environmentOfTab(terminal); return environment && <EnvironmentStrip environment={environment} place={placeOf(terminal)} />; }} leftOutBecause={leftOutBecause} onToggleTarget={(id) => void toggleBroadcastTarget(id)} onFocus={broadcastEnabled ? setBroadcastFocusId : setActiveTerminalId} onPaneClick={(id) => terminalInstancesRef.current.get(id)?.terminal.focus()} onPaneMenu={(id, x, y) => setTabMenu({ id, x, y, inTerminal: true })} onStartResize={beginSplitResize} onAdjustResize={adjustSplitRatio} onResetResize={resetSplitRatio} /></div>
                    {sftpDockVisible && <SftpDock panelRef={sftpDockRef}>{remoteFiles}</SftpDock>}
                  </div>
                  <StatusBar status={activeTerminal ? terminalStatus : undefined} where={where} terminalOf={activeTerminalInstance} notes={sshNotes(activeTerminal?.reopen?.kind === "ssh" ? activeTerminal.reopen.request.ssh : undefined)} messages={pastMessages.length} onWhere={() => setWhereOpen(true)} onMessages={() => setMessagesOpen(true)}>
                    {activeNativeId && <SessionLogStatus log={sessionLogs.get(activeNativeId)} onStart={() => terminalOutputItems(selectedTerminalId)[0].onSelect()} onStop={() => stopSessionLog(activeNativeId)} onShowFolder={openLogFolder} />}{activeTerminal && (remoteProtocol === "telnet" || remoteProtocol === "serial") && endOf(activeTerminal)?.busy === false && <button type="button" className="terminal-status-action" onClick={() => void reconnectTerminal(activeTerminal.id)}><RefreshCw size={12} /> {remoteProtocol === "telnet" ? t("Reconnect Telnet") : t("Reconnect serial")}</button>}
                    <span>v{appVersion}</span>
                  </StatusBar>
              </section>
              {activeView === "files" && (hasSshSession || isFtp) ? (remoteFiles) : activeView === "tunnels" ? (<TunnelsView manager={tunnels} saved={savedTunnels} sessions={savedSessions} tab={tunnelTab} labelOf={(terminalId) => terminalTabs.find((tab) => tab.remoteSessionId === terminalId)?.label} environmentOf={(session) => environmentOf(session, settings.folderMarks)}
                  onNew={() => tunnelTab && setTunnelDraft(tunnelTab)} onNewSaved={(saved) => setTunnelDraft({ saved })} onEditSession={setEditingSession} onDelete={(tunnel) => void deleteTunnel(tunnel)} />) : activeView === "monitor" && sshTerminals.length > 0 ? (<RemoteMonitorView terminals={sshTerminals} servers={settings.monitoringServers ?? NO_MONITORING_SERVERS} onServersChange={saveMonitoringServers} currentId={selectedTerminalId} onOpenTerminal={showTerminalTab} />) : activeView === "transfers" ? (<TransferManagerView transfers={transfers} onCancelTransfer={cancelTransfer} onRetryTransfer={fileActions.retry} />) : activeView === "audit" ? (<AuditHistoryView events={auditEvents} onClear={() => void clearAudit()} />) : activeView === "diagnostics" ? (<NetworkDiagnosticsView host={networkHost} port={networkPort} timeout={networkTimeout} status={networkStatus} addresses={networkAddresses} result={networkResult} fingerprint={networkFingerprint} error={networkError} scanId={networkScanId} scanStatus={networkScanStatus} scanStart={networkScanStart} scanEnd={networkScanEnd} scanConcurrency={networkScanConcurrency} scanScanned={networkScanScanned} scanTotal={networkScanTotal} scanResults={networkScanResults} diagnosticKind={networkDiagnosticKind} diagnosticStatus={networkDiagnosticStatus} pingResult={networkPingResult} tracerouteResult={networkTracerouteResult} traceMaxHops={networkTraceMaxHops} onHostChange={setNetworkHost} onPortChange={setNetworkPort} onTimeoutChange={setNetworkTimeout} onTraceMaxHopsChange={setNetworkTraceMaxHops} onResolve={resolveNetworkHost} onCheckTcp={checkNetworkTcp} onInspectFingerprint={inspectNetworkHostKey} onPing={startNetworkPing} onTraceroute={startNetworkTraceroute} onCancelDiagnostic={cancelNetworkDiagnostic} onScanStartChange={setNetworkScanStart} onScanEndChange={setNetworkScanEnd} onScanConcurrencyChange={setNetworkScanConcurrency} onStartScan={startNetworkScan} onCancelScan={cancelNetworkScan} />) : activeView === "terminal" ? null : (<EmptyProtocolView view={activeView} onAction={() => setQuickConnect({})} />)}

            </div>

            {railOpen && <aside className="right-rail">
              <div className="rail-heading"><span>{t("Session brief")}</span><button aria-label={t("Close session brief")} title={t("Close")} onClick={() => { setRailOpen(false); writeUiPref("railOpen", "0"); }}><X size={15} /></button></div>
                <div className="machine-card">
                <div className="machine-icon"><Server size={18} /></div>
                <div><div className="machine-name">{remoteHost ?? t("This computer")}</div><div className="machine-detail">{remoteHost ? (remoteProtocol === "telnet" ? t("Telnet · unencrypted") : remoteProtocol === "ftp" ? t("FTP · files only") : remoteProtocol === "serial" ? t("Serial · device") : remoteProtocol === "mosh" ? t("Mosh · started over SSH") : remoteProtocol === "rdp" ? t("RDP · isolated helper") : remoteProtocol === "vnc" ? t("VNC · isolated helper") : t("SSH · verified transport")) : t("Local terminal")}</div></div>
                <span className={`machine-live machine-state-${terminalStatus}`}>{terminalStatus === "connected" ? "LIVE" : terminalStatus.toUpperCase()}</span>
              </div>
              <div className="rail-group"><div className="rail-label">{t("Runtime")}</div><Metric label={t("Surface")} value={remoteProtocol === "ftp" ? t("file manager") : remoteProtocol === "web" ? t("web page") : remoteProtocol === "rdp" || remoteProtocol === "vnc" ? t("remote desktop") : remoteHost ? t("remote shell") : localShellLabel(activeTerminal?.localTarget) ?? t("Local shell")} /><Metric label={t("Renderer")} value={remoteProtocol === "rdp" || remoteProtocol === "vnc" ? t("RGBA framebuffer") : remoteProtocol === "web" ? t("system web view") : "xterm-256color"} /><Metric label={t("Process")} value={terminalStatus === "connected" ? t("running") : t("idle")} /></div>

              <div className="rail-callout"><div className="callout-icon"><Network size={15} /></div><div><strong>{remoteHost && terminalStatus !== "connected" ? `${remoteProtocol?.toUpperCase()} ${terminalStatus}` : remoteProtocol === "telnet" ? t("Telnet transport active") : remoteProtocol === "ftp" ? t("FTP session open") : remoteProtocol === "serial" ? t("Serial transport active") : remoteProtocol === "mosh" ? t("Mosh active") : remoteProtocol === "rdp" ? t("RDP helper active") : remoteProtocol === "vnc" ? t("VNC helper active") : remoteHost ? t("SSH transport active") : t("Connect securely")}</strong><p>{remoteHost && terminalStatus !== "connected" ? t("Transport is not connected. Reopen the saved session or use New connection to try again.") : remoteProtocol === "telnet" ? t("This legacy terminal is unencrypted; use SSH for protected administration.") : remoteProtocol === "ftp" ? t("The file manager says whether this connection is encrypted.") : remoteProtocol === "serial" ? t("Serial traffic depends on the connected hardware; MobaRust does not add encryption.") : remoteProtocol === "mosh" ? t("The terminal goes on when the network changes. Open the session without Mosh for files and tunnels.") : remoteProtocol === "rdp" ? t("The remote desktop is isolated behind the native helper boundary; certificate and gateway options remain explicit.") : remoteProtocol === "vnc" ? t("The VNC framebuffer and input stay in the native helper boundary; legacy VNC transport is not SSH-level encryption.") : remoteHost ? t("Host-key verification and native PTY negotiation are active for this shell.") : t("Known-host verification and PTY negotiation are ready for a real SSH connection.")}</p><button onClick={() => setQuickConnect({})}>{remoteHost ? t("Open another session") : t("New connection")} <ExternalLink size={12} /></button></div></div>
            </aside>}
          </div>

        </section>
      </div>

      {paletteOpen && <CommandPalette keyboard={settings.keyboard} actions={[
        { label: t("Split right"), hint: formatShortcut(settings.keyboard.splitRight), icon: PanelRight, run: () => openSplit("right") },
        { label: t("Split down"), hint: formatShortcut(settings.keyboard.splitDown), icon: PanelRight, run: () => openSplit("down") },
        ...(hasSshSession || isFtp ? [{ label: t("Two-panel file manager"), hint: formatShortcut(TWO_PANELS_SHORTCUT), icon: FolderOpen, run: () => changeTwoPanels(true) }] : []),
        { label: t("Rename tab"), hint: formatShortcut("Mod+Shift+R"), icon: TerminalIcon, run: () => window.setTimeout(() => void renameTerminal(selectedTerminalId)) },
        { label: t("Close tab"), hint: formatShortcut(settings.keyboard.closeTab), icon: X, run: () => void requestClose([selectedTerminalId]) },
        { label: t("Reopen closed tab"), hint: formatShortcut("Mod+Shift+T"), icon: RefreshCw, run: reopenClosedTerminal },
        { label: t("Workspaces"), hint: "", icon: PanelRight, run: () => setWorkspacesOpen(true) },
        ...(settings.workspaces ?? []).map((workspace) => ({ label: t("Open workspace: {name}", { name: workspace.name }), hint: "", icon: PanelRight, run: () => void openWorkspaceTabs(workspace, false).then((opened) => { if (opened) setCurrentWorkspaceId(workspace.id); }) })),
        ...(neighborsOf(tabLayouts, selectedTerminalId).length > 0 ? [{ label: t("Move pane to its own tab"), hint: "", icon: PanelRight, run: () => separatePane(selectedTerminalId) }] : []),
        { label: t("Open several sessions"), hint: "", icon: ListChecks, run: () => setGroupPickScope({ path: null }) },
        { label: t("Full screen"), hint: formatShortcut(fullScreenShortcut()), icon: PanelRight, run: toggleFullScreen },
        { label: t("SSH keys and known hosts"), hint: "", icon: KeyRound, run: () => setKeysOpen(true) },
        ...(IS_TAURI && activeTerminal && (!isDesktopTab || canDetachDesktop(activeTerminal)) ? [{ label: isDesktopTab ? (activeTerminal.detachedDesktop ? t("Bring remote desktop back to this window") : t("Move remote desktop to its own window")) : (activeTerminal.detached ? t("Bring terminal back to this window") : t("Move terminal to its own window")), hint: "", icon: ExternalLink, run: () => toggleDetached(selectedTerminalId) }] : []),
        ...(IS_TAURI ? [
          ...(isDesktopTab ? [] : terminalOutputItems(selectedTerminalId).filter((item) => !item.disabled).map((item) => ({ label: item.checked ? t("{label}: turn off", { label: item.label }) : item.label, hint: "", icon: FileText, run: item.onSelect }))),
          { label: t("Open the session log folder"), hint: "", icon: FolderOpen, run: () => openLogFolder() },
        ] : []),
        ...(isDesktopTab ? [] : [{ label: t("Command history"), hint: formatShortcut("Mod+Shift+H"), icon: History, run: () => setHistoryOpen(true) }]),
        ...(isDesktopTab ? [] : ([["previous", -1, "ArrowUp"], ["next", 1, "ArrowDown"]] as const).map(([name, direction, key]) => ({ label: t("Go to the {name} prompt", { name }), hint: formatShortcut(`Mod+${key}`), icon: TerminalIcon, run: () => jumpToPrompt(direction) }))),
        { label: t("Run a command on several servers"), hint: "SSH", icon: Play, run: () => setRunOnHosts([]) },
        { label: t("AI tools"), hint: agentSettings.enabled ? t("On") : t("Off"), icon: Bot, run: () => setAgentsOpen(true) },
        ...(where ? [{ label: t("Show who and where"), hint: formatShortcut(WHERE_SHORTCUT), icon: Server, run: () => setWhereOpen(true) }] : []),
        { label: t("Recent messages"), hint: t("This run"), icon: CircleHelp, run: () => setMessagesOpen(true) },
        { label: t("Look for a new version"), hint: t("Settings"), icon: Download, run: () => openSettings("updates") },
        { label: t("New saved tunnel"), hint: t("Tunnels"), icon: Network, run: () => { setActiveView("tunnels"); setTunnelDraft({ saved: null }); } },
        { label: t("Broadcast input"), hint: formatShortcut("Mod+Shift+D"), icon: Radio, run: () => { stopBroadcast(); setBroadcastOpen(true); } },
      ]} sessions={savedSessions.map((session) => ({ label: session.name, hint: session.protocol, icon: session.protocol === "LOCAL" ? TerminalIcon : Server, run: () => void openSavedSession(session) }))} onClose={() => setPaletteOpen(false)} onNewTerminal={() => startNewTerminal()} onNewShell={startExplicitShell} onNewWslTerminal={openWslTerminalPicker} onQuickConnect={() => { setQuickConnect({}); setPaletteOpen(false); }} onOpenFiles={openSftpView} onOpenSettings={() => { openSettings(); setPaletteOpen(false); }} onOpenCredentials={() => { setCredentialsOpen(true); setPaletteOpen(false); }} onOpenSnippets={() => { setSnippetsOpen(true); setPaletteOpen(false); }} onOpenMacros={() => { setMacrosOpen(true); setPaletteOpen(false); }} onOpenAudit={() => { setActiveView("audit"); setPaletteOpen(false); }} onToggleSidebar={() => { setSidebarOpen((open) => !open); setPaletteOpen(false); }} onFocusPane={focusPane} onSaveTerminalOutput={() => void saveTerminalOutput()} />}
      {tipsOpen && <TipsDialog onClose={closeTips} onBroadcast={() => { closeTips(); setBroadcastOpen(true); }} />}
      {helpOpen && <HelpModal keyboard={settings.keyboard} onClose={() => setHelpOpen(false)} />}
      {quickConnect && <QuickConnectDialog sessions={savedSessions} preset={quickConnect} folders={remoteFolders.map(({ path }) => path)} error={connectionError} onClose={() => { setQuickConnect(null); setConnectionError(null); }} onSubmit={submitConnection} />}
      <AgentRequests manager={agents} settings={agentSettings} onSettings={(next) => void saveSettingsPart({ agents: next }).catch((error) => setConnectionError(t("Settings could not be saved: {error}", { error: String(error) })))} />
      {agentsOpen && <AgentsDialog manager={agents} settings={agentSettings} sessions={savedSessions} environmentOf={(session) => environmentOf(session, settings.folderMarks)} onSettings={(next) => saveSettingsPart({ agents: next })}
        onExport={async (suggestedName, text) => { await invoke<boolean>("local_export_text", { suggestedName, text }); }} onClose={() => setAgentsOpen(false)} />}
      {runOnHosts && <RunOnHosts sessions={savedSessions} preselect={runOnHosts} snippets={snippets} connectTimeoutMs={settings.ssh.connectTimeoutMs} environmentOf={(session) => environmentOf(session, settings.folderMarks)}
        onRan={(sessionId) => recordAudit("commandRun", "SSH", sessionId)} onExport={async (suggestedName, text) => { await invoke<boolean>("local_export_text", { suggestedName, text }); }} onClose={() => setRunOnHosts(null)} />}
      {tunnelDraft && <TunnelEditor draft={tunnelDraft} tunnels={savedTunnels} sessions={savedSessions} onStart={startForward} onSave={saveTunnel} onClose={() => setTunnelDraft(null)} />}
      {wslTerminalOpen && <WslTerminalDialog onClose={() => setWslTerminalOpen(false)} onSelect={startWslTerminal} />}
      {editingSession && <SessionEditor session={editingSession} sessions={savedSessions} folderMarks={settings.folderMarks} colorSchemes={settings.colorSchemes} savedAccent={sessionAccents.get(editingSession.id) ?? "default"} savedRunWithoutAsking={startupPreapproved(editingSession.id, editingSession.startup_command)} onClose={() => setEditingSession(null)} onSave={saveEditedSession} onDuplicate={duplicateSavedSession} />}
      {batchEditorOpen && <SessionBatchEditor sessions={savedSessions} onClose={closeBatchEditor} onSave={applyBatchSessionEdit} />}
      {settingsOpen && <SettingsDialog settings={settings} initialSection={settingsPage} updates={updates} look={look} terminalAppearance={terminalAppearance} error={settingsError} portableVaultStatus={portableVaultStatus} onClose={() => setSettingsOpen(false)} onSave={saveSettings} onReset={resetSettings} onExport={exportSettings} onImport={importSettings} onExportDiagnostics={exportDiagnostics} onPortableCreate={createPortableVault} onPortableUnlock={unlockPortableVault} onPortableLock={lockPortableVault} />}
      {credentialsOpen && <CredentialVaultModal portableVaultStatus={portableVaultStatus} onClose={() => setCredentialsOpen(false)} onSave={saveCredential} onDelete={deleteCredential} onPortableSave={savePortableCredential} onPortableDelete={deletePortableCredential} />}
      {editingRemoteFile && <RemoteEditorModal key={`${editingRemoteFile.sessionId}:${editingRemoteFile.document.path}:${editingRemoteFile.document.revision}`} document={editingRemoteFile.document} quitBlocked={remoteEditorQuitBlocked} onClose={closeRemoteEditor} onReload={reloadRemoteTextFile} onSave={saveRemoteTextFile} onSaveAs={saveRemoteTextFileAs} />}
      {whereOpen && activeTerminal && <WhereDialog where={whereOf(activeTerminal, savedOfTab, shownFolder(activeTerminalInstance()))} name={activeTerminal.label} status={activeTerminal.status} environment={environmentOfTab(activeTerminal)} onClose={() => setWhereOpen(false)} />}
      {messagesOpen && <PastMessages messages={pastMessages} onClose={() => setMessagesOpen(false)} />}
      {historyOpen && <CommandHistory onClose={() => setHistoryOpen(false)} onPaste={(text) => {
        requestTerminalFocus(selectedTerminalId);
        void handleTerminalPaste(selectedTerminalId, nativeTerminalIdsRef.current.get(selectedTerminalId) ?? null, text, settings.general.confirmMultilinePaste);
      }} />}
      {keysOpen && <KeyManager servers={sshTerminals.filter(({ connected }) => connected)} onClose={() => setKeysOpen(false)} />}
      {snippetsOpen && <SnippetsModal snippets={snippets} onClose={() => setSnippetsOpen(false)} onSave={saveSnippet} onDelete={deleteSnippet} onCopy={copySnippet} />}
      {macrosOpen && <MacrosModal key={recordedMacroDraft?.id ?? "macros"} initialDraft={recordedMacroDraft ?? undefined} macros={macros} terminals={terminalTabs} savedSessions={savedSessions} guardOf={guardOf} onClose={() => { setMacrosOpen(false); setRecordedMacroDraft(null); }} onSave={saveMacro} onDelete={deleteMacro} onRun={runMacro} />}
      {treeMenu && <MenuPopup key={treeMenu.kind} label={t("Session list")} items={treeMenuItems(treeMenu)} x={treeMenu.x} y={treeMenu.y} onClose={() => setTreeMenu(null)} />}
      {tabMenu && <MenuPopup key={tabMenu.choose ?? "tab"} label={t("Terminal tab")} x={tabMenu.x} y={tabMenu.y} items={tabMenuItems(tabMenu.id, tabMenu.inTerminal, tabMenu.choose)} onClose={() => setTabMenu(null)} />}
      {groupPickScope && <GroupPicker title={groupPickScope.path === null ? t("Open several sessions") : t("Open sessions in {path}", { path: groupPickScope.path })} preselect={groupPickScope.path !== null} openIds={new Set(openCounts.keys())} concurrency={GROUP_OPEN_CONCURRENCY}
        sessions={groupPickScope.path === null ? savedSessions : savedSessions.filter((session) => groupPickScope.ids.includes(session.id))} onClose={() => setGroupPickScope(null)}
        onOpen={(choice) => { setGroupPickScope(null); void openChosenSessions(groupPickScope.path ?? t("Chosen sessions"), choice); }} />}
      {sessionImportOpen && <SessionImportDialog onClose={() => setSessionImportOpen(false)} onImported={(message) => { refreshSavedSessions(); setSessionNotice(message); setConnectionError(null); }} />}
      {markedFolder && <FolderMarksDialog path={markedFolder} mark={settings.folderMarks?.[markedFolder] ?? {}} around={markedFolder.includes("/") ? { environment: folderValue(settings.folderMarks, markedFolder.split("/").slice(0, -1).join("/"), "environment") } : {}} onClose={() => setMarkedFolder(null)} onSave={async (mark) => {
        const others = Object.entries(settingsRef.current.folderMarks ?? {}).filter(([path]) => path !== markedFolder);
        await saveSettingsPart({ folderMarks: Object.fromEntries(mark.environment || mark.icon ? [...others, [markedFolder, mark]] : others) });
        setMarkedFolder(null);
      }} />}
      {workspacesOpen && <WorkspacesDialog workspaces={settings.workspaces ?? []} currentId={currentWorkspaceId} openTabs={terminalTabs.length} onClose={() => setWorkspacesOpen(false)}
        onCapture={(name, cold) => {
          const { workspace, leftOut } = captureTabs(name, cold);
          if (leftOut.length > 0) setSessionNotice(t("Left out, because they are not saved sessions: {leftOut}.", { leftOut: leftOut.join(", ") }));
          return workspace;
        }}
        onSave={async (workspaces, current) => { await saveSettingsPart({ workspaces }); if (current) setCurrentWorkspaceId(current); }}
        onOpen={(workspace, { closeOthers, template }) => {
          setWorkspacesOpen(false);
          void openWorkspaceTabs(workspace, closeOthers).then((opened) => { if (opened) setCurrentWorkspaceId(template ? null : workspace.id); });
        }} />}
      {broadcastOpen && <BroadcastModal terminals={terminalTabs} selectedIds={broadcastTargetIds} guardOf={guardOf}
        onClose={closeBroadcastSettings}
        onToggle={(id) => setBroadcastTargetIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
        onEnable={async () => {
          const guarded = broadcastTargetIds.filter(guardOf);
          if (guarded.length > 0 && !await confirmGuarded(guardOf(guarded[0]), t("Everything you type also goes to {guarded}.", { guarded: guarded.map((id) => terminalTabsRef.current.find((tab) => tab.id === id)?.label).join(", ") }), t("Enable broadcast"))) return;
          if (broadcastTargetIds.length === 0 || broadcastTargetIds.some((id) => terminalAuditStateRef.current.get(id) !== "connected")) {
            return t("Select only ready terminals before enabling broadcast.");
          }
          if (broadcastTargetIds.some((id) => {
            const nativeId = nativeTerminalIdsRef.current.get(id);
            return nativeId !== undefined && terminalInputQueueRef.current.hasPendingWrites(nativeId);
          })) {
            return t("A selected terminal is still sending earlier input. Wait, then check its command line before enabling broadcast.");
          }
          const firstTarget = broadcastTargetIds.includes(selectedTerminalId) ? selectedTerminalId : broadcastTargetIds[0];
          setBroadcastFocusId(firstTarget);
          setBroadcast(broadcastTargetIds);
          setBroadcastOpen(false);
          setConnectionError(null);
          setSessionNotice(null);
          requestTerminalFocus(firstTarget);
        }}
      />}
    </main></SavedLoginsContext>
  );
}

function toggleFullScreen() {
  if (IS_TAURI) void invoke("window_toggle_full_screen").catch(() => undefined);
}

function detailSearchSegments(detail: string): string[] {
  const parts: string[] = [];
  for (const chunk of detail.split(/\s+·\s+|@|\s+/)) {
    if (!chunk) continue;
    // Separate trailing `:port` without breaking IPv6 colons (e.g. `[::1]:22`).
    const portMatch = /^(.*):(\d+)$/.exec(chunk);
    if (portMatch) {
      if (portMatch[1]) parts.push(portMatch[1]);
      parts.push(portMatch[2]);
    } else {
      parts.push(chunk);
    }
  }
  return parts;
}

function toSessionListItem(session: SavedSession): SessionListItem {
  if (session.protocol === "LOCAL") {
    return { id: session.id, name: session.name, detail: t("Local shell · localhost"), type: "LOCAL", folder: session.folder ?? t("Local terminals"), active: true, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
  }
  if (session.protocol === "SERIAL" && session.serial_profile) {
    return { id: session.id, name: session.name, detail: `${session.serial_profile.device} · ${session.serial_profile.baud_rate}`, type: session.protocol, folder: session.folder ?? t("Serial devices"), active: false, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
  }
  if (session.protocol === "TELNET") {
    const port = session.port && session.port !== 23 ? `:${session.port}` : "";
    return { id: session.id, name: session.name, detail: t("{hostname}{port} · unencrypted", { hostname: session.hostname, port }), type: session.protocol, folder: session.folder ?? t("Telnet sessions"), active: false, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
  }
  if (session.protocol === "WEB") {
    const web = session.options?.web;
    return { id: session.id, name: session.name, detail: `${web ? hostOf(web.address) : session.hostname}${web?.address.startsWith("http:") ? " · unencrypted" : ""}`, type: session.protocol, folder: session.folder ?? t("Web pages"), active: false, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
  }
  const user = session.username ? `${session.username}@` : "";
  const port = session.port && session.port !== (session.protocol === "FTP" ? 21 : 22) ? `:${session.port}` : "";
  const plain = session.protocol === "FTP" && session.options?.ftp?.security === "none" ? " · unencrypted" : "";
  return { id: session.id, name: session.name, detail: `${user}${session.hostname}${port}${plain}`, type: session.protocol, folder: session.folder ?? "Unfiled", active: false, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
}

function groupSessionsByFolder(sessions: SessionListItem[]): Array<[string, SessionListItem[]]> {
  const groups = new Map<string, SessionListItem[]>();
  sessions.forEach((session) => {
    const folder = session.folder.trim() || "Unfiled";
    groups.set(folder, [...(groups.get(folder) ?? []), session]);
  });
  return [...groups.entries()].sort(([first], [second]) => first.localeCompare(second));
}

const NO_FOLDERS: string[] = [];
/** Stands for the hosts of an SSH config in the list; no folder can have this name. */
const CONFIG_GROUP = "/ssh-config";

type TreeMenu = { x: number; y: number } & ({ kind: "root" } | { kind: "folder"; path: string } | { kind: "session" | "move"; id: string });

type VirtualItem = { key: string; height: number; depth: number; node: ReactNode };
const FOLDER_ITEM_HEIGHT = 28;
const SESSION_ITEM_HEIGHT = 30;
const VIRTUAL_OVERSCAN_PX = 600;

// Renders only the rows near the visible part of the scrolling `.session-list`, so a tree of thousands of sessions costs the same as one screenful.
function VirtualRows({ items }: { items: VirtualItem[] }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 900 });
  const offsets = useMemo(() => {
    const result = [0];
    for (const item of items) result.push(result[result.length - 1] + item.height);
    return result;
  }, [items]);
  useLayoutEffect(() => {
    const host = hostRef.current;
    const scroller = host?.closest<HTMLElement>(".session-list");
    if (!host || !scroller) return;
    const update = () => setView((current) => {
      const next = { top: scroller.scrollTop - host.offsetTop, height: scroller.clientHeight };
      return Math.abs(next.top - current.top) < 40 && next.height === current.height ? current : next;
    });
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => { scroller.removeEventListener("scroll", update); observer.disconnect(); };
  }, []);
  const firstVisible = (y: number) => { let low = 0; let high = items.length; while (low < high) { const mid = (low + high) >> 1; if (offsets[mid + 1] <= y) low = mid + 1; else high = mid; } return low; };
  const start = firstVisible(view.top - VIRTUAL_OVERSCAN_PX);
  const end = Math.min(items.length, firstVisible(view.top + view.height + VIRTUAL_OVERSCAN_PX) + 1);
  return <div ref={hostRef} className="virtual-rows" style={{ height: offsets[items.length] }}>
    {items.slice(start, end).map((item, index) => <div key={item.key} className="virtual-row" style={{ top: offsets[start + index], height: item.height, paddingInlineStart: item.depth * 10 }}>{item.node}</div>)}
  </div>;
}

function SessionBatchEditor({ sessions, onClose, onSave }: {
  sessions: SavedSession[];
  onClose: () => void;
  onSave: (edit: SessionBatchEdit) => Promise<void>;
}) {
  const [folderFilter, setFolderFilter] = useState("");
  const [nameFilter, setNameFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [move, setMove] = useState(false);
  const [folder, setFolder] = useState("");
  const [username, setUsername] = useState("");
  const [keyRef, setKeyRef] = useState("");
  const [credentialRef, setCredentialRef] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const folders = useMemo(() => folderTree(sessions.map(({ folder }) => normalizeFolder(folder, "Unfiled"))), [sessions]);
  const query = nameFilter.trim().toLowerCase();
  const shown = sessions.filter((session) =>
    (!folderFilter || inFolder(normalizeFolder(session.folder, "Unfiled"), folderFilter))
    && (!query || session.name.toLowerCase().includes(query) || session.hostname.toLowerCase().includes(query)),
  );
  const sshCount = sessions.filter(({ id, protocol }) => selected.has(id) && protocol === "SSH").length;
  const nextUsername = sshCount ? username.trim() : "";
  const nextKey = sshCount ? keyRef : "";
  const canSave = selected.size > 0 && Boolean(move || nextUsername || nextKey.trim());

  const toggle = (id: string, checked: boolean) => setSelected((current) => {
    const next = new Set(current);
    if (checked) next.add(id);
    else next.delete(id);
    return next;
  });
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSave || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        ids: [...selected],
        folder: move ? folder : undefined,
        username: nextUsername || undefined,
        key: nextKey.trim() ? { kind: "privateKey", keyRef: nextKey, credentialRef: credentialRef.trim() || null } : undefined,
      });
    } catch (error) {
      setError(String(error));
    } finally {
      setSaving(false);
    }
  };
  const close = () => { if (!saving) onClose(); };
  return <Modal labelledBy="session-batch-title" onClose={close}>
    <form className="session-editor session-batch-editor" onSubmit={(event) => void submit(event)}>
      <header className="session-editor-heading">
        <div><h2 id="session-batch-title">{t("Edit saved sessions")}</h2><p>{t("Choose profiles and apply the same changes to them.")}</p></div>
        <button type="button" className="icon-button" aria-label={t("Close bulk editing")} onClick={close} disabled={saving}><X size={17} /></button>
      </header>
      <fieldset disabled={saving}>
        <div className="session-editor-grid">
          <label>{t("Folder filter")}<select value={folderFilter} onChange={(event) => setFolderFilter(event.target.value)}><option value="">{t("All folders")}</option>{folders.map(({ path }) => <option value={path} key={path}>{path}</option>)}</select></label>
          <label>{t("Find sessions")}<input value={nameFilter} data-initial-focus onChange={(event) => setNameFilter(event.target.value)} placeholder={t("Name or host")} /></label>
        </div>
        <div className="import-summary"><span>{t("{size} selected · {sshCount} SSH · {count} shown", { size: selected.size, sshCount, count: shown.length })}</span><span>
          <button type="button" className="link-button" disabled={!shown.length} onClick={() => setSelected((current) => new Set([...current, ...shown.map(({ id }) => id)]))}>{t("Select shown")}</button>
          {" · "}<button type="button" className="link-button" disabled={!selected.size} onClick={() => setSelected(new Set())}>{t("Clear selection")}</button>
        </span></div>
        <ul className="group-picker-list session-batch-list">{shown.map((session) => <li key={session.id}><label>
          <input type="checkbox" checked={selected.has(session.id)} onChange={(event) => toggle(session.id, event.target.checked)} />
          <span title={session.name}>{session.name}</span><code>{session.protocol}</code>
        </label></li>)}</ul>
        <div className="session-editor-grid">
          <label className="quick-connect-check-row"><input type="checkbox" checked={move} onChange={(event) => setMove(event.target.checked)} /> {t("Move selected profiles")}</label>
          <label>{t("Destination folder")}<input value={folder} disabled={!move} placeholder={t("Unfiled")} onChange={(event) => setFolder(event.target.value)} /><small>{t("Use / for subfolders. Leave blank for Unfiled.")}</small></label>
          <label>{t("SSH username")}<input value={username} disabled={sshCount === 0} onChange={(event) => setUsername(event.target.value)} placeholder={t("Keep current username")} /></label>
          <label>{t("SSH private key path")}<input value={keyRef} disabled={sshCount === 0} onChange={(event) => setKeyRef(event.target.value)} placeholder={t("Keep current authentication")} /></label>
          {keyRef.trim() && <label className="quick-connect-wide">{t("Vault passphrase reference")} <span className="optional">{t("optional")}</span><input value={credentialRef} disabled={sshCount === 0} onChange={(event) => setCredentialRef(event.target.value)} /></label>}
        </div>
      </fieldset>
      {error && <div className="connect-error" role="alert">{error}</div>}
      <div className="session-editor-footer">
        <span className="remote-editor-safety">{t("SSH settings apply to the {sshCount} selected SSH profiles.", { sshCount })}</span>
        <div><button type="button" className="outline-button" disabled={saving} onClick={close}>{t("Cancel")}</button><button type="submit" className="primary-button" disabled={!canSave || saving}>{saving ? t("Applying…") : t("Apply changes")}</button></div>
      </div>
    </form>
  </Modal>;
}

function AuditHistoryView({ events, onClear }: { events: AuditEvent[]; onClear: () => void }) {
  return <section className="audit-manager" aria-label={t("Local audit history")}>
    <div className="audit-manager-heading"><div><span className="eyebrow">{t("LOCAL / AUDIT")}</span><strong>{t("Audit history")}</strong><p>{t("Bounded lifecycle facts only. Terminal commands, remote paths, hostnames, errors, and credential material are never recorded.")}</p></div><button type="button" className="outline-button danger-button" onClick={onClear} disabled={events.length === 0}><Trash2 size={14} /> {t("Clear history")}</button></div>
    <div className="audit-manager-meta"><span>{t("{count} of 1,000 events retained", { count: events.length })}</span><span className="remote-files-safe"><ShieldCheck size={13} /> {t("Separate from sessions and vault")}</span></div>
    {events.length === 0 ? <div className="audit-empty"><History size={22} /><strong>{t("No audit events yet")}</strong><span>{t("Connection and transfer lifecycle events will appear here without recording terminal input.")}</span></div> : <div className="audit-list">{events.slice().reverse().map((event) => <div className="audit-row" key={event.id}><div className="audit-row-icon"><History size={15} /></div><div className="audit-row-copy"><strong>{auditEventLabel(event.kind)}</strong><small>{event.protocol ?? "LOCAL"} · {new Date(event.timestamp * 1000).toLocaleString()}</small></div></div>)}</div>}
    <div className="audit-manager-note">{t("Audit history is local and bounded. It is not included in secret-free session exports and never becomes a terminal transcript.")}</div>
  </section>;
}

function auditEventLabel(kind: AuditEventKind): string {
  if (kind === "sessionOpened") return t("Session opened");
  if (kind === "connectionSucceeded") return t("Connection succeeded");
  if (kind === "connectionFailed") return t("Connection failed");
  if (kind === "disconnected") return t("Disconnected");
  if (kind === "transferCompleted") return t("Transfer completed");
  if (kind === "commandRun") return t("Command run on several servers");
  return t("Transfer failed");
}

function NetworkDiagnosticsView({ host, port, timeout, status, addresses, result, fingerprint, error, scanId, scanStatus, scanStart, scanEnd, scanConcurrency, scanScanned, scanTotal, scanResults, diagnosticKind, diagnosticStatus, pingResult, tracerouteResult, traceMaxHops, onHostChange, onPortChange, onTimeoutChange, onTraceMaxHopsChange, onResolve, onCheckTcp, onInspectFingerprint, onPing, onTraceroute, onCancelDiagnostic, onScanStartChange, onScanEndChange, onScanConcurrencyChange, onStartScan, onCancelScan }: {
  host: string;
  port: string;
  timeout: string;
  status: "idle" | "running" | "ready" | "error";
  addresses: string[];
  result: TcpCheckResult | null;
  fingerprint: SshHostKeyInspection | null;
  error: string | null;
  scanId: string | null;
  scanStatus: "idle" | "running" | "completed" | "cancelled" | "failed";
  scanStart: string;
  scanEnd: string;
  scanConcurrency: string;
  scanScanned: number;
  scanTotal: number;
  scanResults: TcpCheckResult[];
  diagnosticKind: "ping" | "traceroute" | null;
  diagnosticStatus: "idle" | "running" | "completed" | "cancelled" | "failed";
  pingResult: PingResult | null;
  tracerouteResult: TracerouteResult | null;
  traceMaxHops: string;
  onHostChange: (value: string) => void;
  onPortChange: (value: string) => void;
  onTimeoutChange: (value: string) => void;
  onTraceMaxHopsChange: (value: string) => void;
  onResolve: () => void;
  onCheckTcp: () => void;
  onInspectFingerprint: () => void;
  onPing: () => void;
  onTraceroute: () => void;
  onCancelDiagnostic: () => void;
  onScanStartChange: (value: string) => void;
  onScanEndChange: (value: string) => void;
  onScanConcurrencyChange: (value: string) => void;
  onStartScan: () => void;
  onCancelScan: () => void;
}) {
  const statusLabel = status === "running" ? t("Running") : status === "ready" ? t("Ready") : status === "error" ? t("Needs attention") : t("Idle");
  const scanActive = scanStatus === "running";
  const diagnosticActive = diagnosticStatus === "running";
  const scanProgress = scanTotal > 0 ? Math.min(100, Math.round((scanScanned / scanTotal) * 100)) : 0;
  return <section className="diagnostics-view" aria-label={t("Network diagnostics")}>
    <div className="diagnostics-toolbar">
      <div><span className="eyebrow">{t("NETWORK / DIAGNOSTICS")}</span><strong>{t("Inspect one explicit target")}</strong><p>{t("Resolve a hostname, check one TCP port, or run a bounded range from the desktop runtime. Nothing starts automatically.")}</p></div>
      <div className={`diagnostics-status diagnostics-${status}`}><span /> {statusLabel}</div>
    </div>
    <div className="diagnostics-target">
      <label className="diagnostics-host">{t("Target host or IP")}<input value={host} onChange={(event) => onHostChange(event.target.value)} placeholder={t("127.0.0.1 or host.example")} /></label>
      <label>{t("TCP port")}<input inputMode="numeric" pattern="[0-9]+" value={port} onChange={(event) => onPortChange(event.target.value)} /></label>
      <label>{t("Timeout ms")}<input inputMode="numeric" pattern="[0-9]+" value={timeout} onChange={(event) => onTimeoutChange(event.target.value)} /></label>
    </div>
    <div className="diagnostics-actions"><button className="outline-button" onClick={onResolve} disabled={status === "running" || diagnosticActive}><Search size={14} /> {t("Resolve DNS")}</button><button className="primary-button" onClick={onCheckTcp} disabled={status === "running" || diagnosticActive}><Network size={14} /> {t("Check TCP port")}</button><button className="outline-button" onClick={onInspectFingerprint} disabled={status === "running" || diagnosticActive}><KeyRound size={14} /> {t("Inspect SSH key")}</button><button className="outline-button" onClick={onPing} disabled={diagnosticActive}><Radio size={14} /> {t("Ping")}</button><button className="outline-button" onClick={onTraceroute} disabled={diagnosticActive}><Activity size={14} /> {t("Traceroute")}</button>{diagnosticActive && <button className="outline-button danger-button" onClick={onCancelDiagnostic}><CircleX size={14} /> {t("Cancel {diagnosticKind}", { diagnosticKind })}</button>}</div>
    <div className="diagnostics-trace-options"><label>{t("Traceroute max hops")}<input inputMode="numeric" pattern="[0-9]+" value={traceMaxHops} onChange={(event) => onTraceMaxHopsChange(event.target.value)} disabled={diagnosticActive} /><small>{t("1–32 hops; platform permissions may limit results.")}</small></label></div>
    {error && <div className="connect-error diagnostics-error" role="alert"><CircleX size={14} /><span>{error}</span></div>}
    <div className="diagnostics-results">
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">{t("DNS / ADDRESSES")}</span><Search size={15} /></div><h3>{addresses.length > 0 ? tn(addresses.length, "{n} address", "{n} addresses") : t("No lookup yet")}</h3>{addresses.length > 0 ? <div className="diagnostic-addresses">{addresses.map((address) => <code key={address}>{address}</code>)}</div> : <p>{t("Enter a target and run an explicit lookup. Results are kept in this view only.")}</p>}</article>
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">{t("TCP / REACHABILITY")}</span><Network size={15} /></div>{result ? <><h3>{result.host}:{result.port}</h3><div className={`diagnostic-result diagnostic-result-${result.status}`}><span /> {result.status === "open" ? t("Open") : result.status === "closed" ? t("Closed") : result.status === "timed-out" ? t("Timed out") : t("Failed")}</div><p>{t("The result describes TCP reachability only; it does not authenticate or identify the service.")}</p></> : <><h3>{t("No TCP check yet")}</h3><p>{t("Choose a port explicitly, then run a bounded connection check.")}</p></>}</article>
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">{t("SSH / HOST KEY")}</span><KeyRound size={15} /></div>{fingerprint ? <><h3>{fingerprint.host}:{fingerprint.port}</h3><div className="diagnostic-fingerprint"><code>{fingerprint.fingerprint}</code></div><p>{t("Observed during one unauthenticated SSH handshake. Nothing was added to known_hosts.")}</p></> : <><h3>{t("No SSH key observed")}</h3><p>{t("Inspect an explicit SSH target to read its server fingerprint without using credentials.")}</p></>}</article>
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">{t("ICMP / PING")}</span><Radio size={15} /></div>{pingResult ? <><h3>{pingResult.reachable ? t("Reachable") : t("No reply")}</h3><div className={`diagnostic-result ${pingResult.reachable ? "diagnostic-result-open" : "diagnostic-result-closed"}`}><span /> {t("{elapsedMs} ms observed", { elapsedMs: pingResult.elapsedMs })}</div><p>{t("One platform-native echo request was sent to the explicit target.")}</p></> : <><h3>{t("No ping yet")}</h3><p>{t("Ping uses one bounded platform-native probe and can be cancelled.")}</p></>}</article>
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">{t("PATH / TRACEROUTE")}</span><Activity size={15} /></div>{tracerouteResult ? <><h3>{tracerouteResult.reached ? t("Destination reached") : t("Path incomplete")}</h3><div className={`diagnostic-result ${tracerouteResult.reached ? "diagnostic-result-open" : "diagnostic-result-timed-out"}`}><span /> {t("{count} hop lines · {elapsedMs} ms", { count: tracerouteResult.hops.length, elapsedMs: tracerouteResult.elapsedMs })}</div><pre className="diagnostic-hops">{tracerouteResult.hops.length > 0 ? tracerouteResult.hops.join("\n") : t("No hop output returned.")}</pre></> : <><h3>{t("No route trace yet")}</h3><p>{t("Traceroute is bounded to the selected maximum hops and timeout.")}</p></>}</article>
    </div>
    <section className="diagnostics-scan" aria-label={t("Bounded TCP port scan")}>
      <div className="diagnostics-scan-heading"><div><span className="eyebrow">{t("TCP / BOUNDED SCAN")}</span><h3>{t("Scan an explicit range")}</h3><p>{t("Maximum 4096 ports, maximum 128 concurrent checks, and a visible cancellation control.")}</p></div><span className={`diagnostics-scan-state scan-${scanStatus}`}>{scanStatus === "idle" ? t("Ready") : scanStatus}</span></div>
      <div className="diagnostics-scan-fields"><label>{t("Start port")}<input inputMode="numeric" pattern="[0-9]+" value={scanStart} onChange={(event) => onScanStartChange(event.target.value)} disabled={scanActive} /></label><label>{t("End port")}<input inputMode="numeric" pattern="[0-9]+" value={scanEnd} onChange={(event) => onScanEndChange(event.target.value)} disabled={scanActive} /></label><label>{t("Concurrency")}<input inputMode="numeric" pattern="[0-9]+" value={scanConcurrency} onChange={(event) => onScanConcurrencyChange(event.target.value)} disabled={scanActive} /></label><div className="diagnostics-scan-action">{scanActive ? <button className="outline-button" onClick={onCancelScan}><CircleX size={14} /> {t("Cancel scan")}</button> : <button className="primary-button" onClick={onStartScan}><Search size={14} /> {t("Start bounded scan")}</button>}</div></div>
      {(scanStatus !== "idle" || scanResults.length > 0) && <div className="diagnostics-scan-progress"><div className="diagnostics-progress-label"><span>{scanId ? t("Scan {scanId}", { scanId: scanId.slice(0, 8) }) : t("Scan")}</span><strong>{scanScanned}/{scanTotal || "—"} · {scanProgress}%</strong></div><div className="diagnostics-progress-track"><span style={{ width: `${scanProgress}%` }} /></div><div className="diagnostics-open-results">{scanResults.length > 0 ? scanResults.filter((item) => item.status === "open").map((item) => <code key={item.port}>{t("{port} open", { port: item.port })}</code>) : <span>{t("No open ports reported yet.")}</span>}</div></div>}
    </section>
    <NetworkTools />
    <div className="diagnostics-note"><ShieldCheck size={14} /><span>{t("Safety boundary: target, range, hop limit, concurrency, timeout, and action are explicit. SSH key inspection uses no credentials, agent, personal key, or known_hosts file; results are diagnostics only.")}</span></div>
  </section>;
}

function EmptyProtocolView({ view, onAction }: { view: "files" | "monitor"; onAction?: () => void }) {
  const isFiles = view === "files";
  return <section className="empty-protocol"><div className="empty-protocol-art"><div className="empty-ring ring-one" /><div className="empty-ring ring-two" />{isFiles ? <Folder size={24} /> : <Gauge size={24} />}</div><h2>{isFiles ? t("Open an SSH session to browse files") : t("Connect an SSH session to inspect it")}</h2><p>{isFiles ? t("Connect to a server and its files appear here and beside the terminal.") : t("See load, memory and disk use once you are connected.")}</p>{onAction && <button className="outline-button" onClick={onAction}><Network size={14} /> {t("New connection")}</button>}</section>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="metric"><span>{label}</span><strong>{value}</strong></div>;
}

function HelpModal({ keyboard, onClose }: { keyboard: AppSettings["keyboard"]; onClose: () => void }) {
  return <Modal label={t("MobaRust help")} onClose={onClose}>
    <section className="help-modal">
      <div className="session-editor-heading">
        <div><span className="eyebrow">{t("MOBA / HELP")}</span><h2>{t("Operate safely")}</h2><p>{t("Shortcuts, protocol boundaries, and the local-only testing posture.")}</p></div>
        <button type="button" className="icon-button" aria-label={t("Close help")} onClick={onClose}><X size={17} /></button>
      </div>
      <div className="help-grid">
        <section className="help-section"><span className="settings-section-label">{t("Shortcuts")}</span><div className="help-shortcut"><span>{t("New connection")}</span><kbd>{formatShortcut(keyboard.quickConnect)}</kbd></div><div className="help-shortcut"><span>{t("Command palette")}</span><kbd>{formatShortcut(keyboard.commandPalette)}</kbd></div><div className="help-shortcut"><span>{t("New local terminal")}</span><kbd>{formatShortcut(keyboard.newTerminal)}</kbd></div><div className="help-shortcut"><span>{t("Close tab")}</span><kbd>{formatShortcut(keyboard.closeTab)}</kbd></div><div className="help-shortcut"><span>{t("Focus pane")}</span><kbd>{formatShortcut(keyboard.focusPane)}</kbd></div><div className="help-shortcut"><span>{t("Split right / down")}</span><kbd>{formatShortcut(keyboard.splitRight)} / {formatShortcut(keyboard.splitDown)}</kbd></div>{fixedShortcuts().map(([label, keys]) => <div className="help-shortcut" key={label}><span>{label}</span><kbd>{keys}</kbd></div>)}{!usesMacShortcuts() && <p>{t("Inside a terminal, plain Ctrl+letter keys go to the shell. Add Shift to use the app shortcut, for example Ctrl Shift N.")}</p>}<div className="help-shortcut"><span>{t("Emergency broadcast disable")}</span><kbd>{t("{emergencyBroadcastDisable} / Esc", { emergencyBroadcastDisable: formatShortcut(keyboard.emergencyBroadcastDisable) })}</kbd></div></section>
        <section className="help-section"><span className="settings-section-label">{t("Security boundary")}</span><p>{t("Credential references may appear in session configuration, but passwords, passphrases, private-key bytes, and agent material stay in the Rust/native layer.")}</p><p>{t("Remote terminal output is treated as untrusted text. Pasted multiline commands require confirmation by default.")}</p></section>
        <section className="help-section"><span className="settings-section-label">{t("Protocol posture")}</span><p>{t("SSH provides host-key verification, native PTY, SFTP, forwarding, bounded reconnect, and cancellation. Telnet and serial are clearly marked as unencrypted transports.")}</p><p>{t("RDP and VNC run behind controlled native helper boundaries; packaging and cross-platform interoperability remain explicit release gates.")}</p></section>
        <section className="help-section"><span className="settings-section-label">{t("Safe testing")}</span><p>{t("Local validation uses temporary fixtures, synthetic credentials, and loopback services only. It does not inspect personal SSH directories, GitHub keys, your SSH agent, keychains, real hosts, or attached serial devices.")}</p></section>
      </div>
      <div className="session-editor-footer"><span className="remote-editor-safety"><ShieldCheck size={13} /> {t("No credentials are read by this help screen")}</span><div><button type="button" className="primary-button" onClick={onClose}>{t("Done")}</button></div></div>
    </section>
  </Modal>;
}

/** A longer list is slow to draw and nobody walks through it. */
const PALETTE_ROWS = 60;

function CommandPalette({ keyboard, onClose, onNewTerminal, onNewShell, onNewWslTerminal, onQuickConnect, onOpenFiles, onOpenSettings, onOpenCredentials, onOpenSnippets, onOpenMacros, onOpenAudit, onToggleSidebar, onFocusPane, onSaveTerminalOutput, actions, sessions }: { actions: Array<{ label: string; hint: string; icon: LucideIcon; run: () => void }>; sessions: Array<{ label: string; hint: string; icon: LucideIcon; run: () => void }>; keyboard: AppSettings["keyboard"]; onClose: () => void; onNewTerminal: () => void; onNewShell: (shell: LocalShellChoice) => void; onNewWslTerminal: () => void; onQuickConnect: () => void; onOpenFiles: () => void; onOpenSettings: () => void; onOpenCredentials: () => void; onOpenSnippets: () => void; onOpenMacros: () => void; onOpenAudit: () => void; onToggleSidebar: () => void; onFocusPane: () => void; onSaveTerminalOutput: () => void }) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const shells = useInstalledShells();
  const matches = [
    ...quickActions(keyboard, shells)
      .filter((action) => action.label !== t("Command palette"))
      .map((action) => ({
        ...action,
        run: action.shell ? () => onNewShell(action.shell!) : action.label === t("New local terminal") ? onNewTerminal
          : action.label === t("New WSL terminal") ? onNewWslTerminal
            : action.label === t("New connection") ? onQuickConnect
            : action.label === t("Open SFTP") ? onOpenFiles
              : action.label === t("Settings") ? onOpenSettings
                : action.label === t("Credential vault") ? onOpenCredentials
                    : action.label === t("Snippets") ? onOpenSnippets
                      : action.label === t("Macros") ? onOpenMacros
                        : action.label === t("Audit history") ? onOpenAudit
                          : action.label === t("Focus pane") ? onFocusPane
                          : onClose,
      })),
    { label: t("Toggle sidebar"), hint: formatShortcut(keyboard.toggleSidebar), icon: PanelLeftClose, run: onToggleSidebar },
    { label: t("Save terminal output"), hint: t("Active text terminal"), icon: ArrowDownToLine, run: onSaveTerminalOutput },
    ...actions,
    ...(query.trim() ? sessions : []),
  ].filter((action) => action.label.toLowerCase().includes(query.trim().toLowerCase()));
  const commands = matches.slice(0, PALETTE_ROWS);

  useEffect(() => setActiveIndex(0), [query]);
  useEffect(() => { document.getElementById(`command-${activeIndex}`)?.scrollIntoView({ block: "nearest" }); }, [activeIndex]);

  const execute = (index: number) => {
    const action = commands[index];
    if (!action) return;
    action.run();
    onClose();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => commands.length === 0 ? 0 : (index + 1) % commands.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => commands.length === 0 ? 0 : (index - 1 + commands.length) % commands.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      execute(activeIndex);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  return <Modal label={t("Command palette")} onClose={onClose}><section className="command-palette"><div className="palette-search"><Search size={17} /><input data-initial-focus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={handleKeyDown} placeholder={t("Search commands and sessions")} aria-label={t("Search commands and sessions")} aria-controls="command-palette-list" aria-activedescendant={commands[activeIndex] ? `command-${activeIndex}` : undefined} /><kbd>ESC</kbd></div><div className="palette-section-label">{t("Actions")}</div>{commands.length > 0 ? <div id="command-palette-list" role="listbox" aria-label={t("Available commands")}>{commands.map((action, index) => { const ActionIcon = action.icon; return <button key={`${index}:${action.label}`} id={`command-${index}`} type="button" role="option" aria-selected={index === activeIndex} className={`palette-item ${index === activeIndex ? "active" : ""}`} onMouseEnter={() => setActiveIndex(index)} onClick={() => execute(index)}><ActionIcon size={16} /><span>{action.label}</span><kbd>{action.hint}</kbd></button>; })}</div> : <div className="palette-empty">{t("No matching commands")}</div>}{matches.length > commands.length && <div className="palette-empty" role="status">{t("The first {count} are shown. Type a name to find the others.", { count: PALETTE_ROWS })}</div>}<div className="palette-footer"><span>{t("Navigate")} <b>↑ ↓</b></span><span>{t("Run")} <b>↵</b></span><span>{t("Close")} <b>{t("esc")}</b></span></div></section></Modal>;
}

function WslTerminalDialog({ onClose, onSelect }: { onClose: () => void; onSelect: (distribution: string) => void }) {
  const [distributions, setDistributions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!IS_TAURI) {
      setLoading(false);
      setError(t("WSL discovery requires the Windows desktop runtime."));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setDistributions(await invoke<string[]>("terminal_list_wsl"));
    } catch (refreshError) {
      setDistributions([]);
      setError(String(refreshError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const platformMessage = error?.includes("not available on this platform")
    ? t("WSL is available only in the Windows desktop build.")
    : error;

  return <Modal label={t("New WSL terminal")} onClose={onClose}>
    <section className="quick-connect">
      <div className="quick-connect-heading">
        <div>
          <span className="eyebrow">{t("LOCAL / WINDOWS")}</span>
          <h2>{t("New WSL terminal")}</h2>
          <p>{t("Choose an installed distribution. MobaRust does not execute a shell to discover or launch it.")}</p>
        </div>
        <button type="button" className="icon-button" aria-label={t("Close WSL terminal picker")} onClick={onClose}><X size={17} /></button>
      </div>
      <div className="wsl-dialog-body">
        {loading ? <div className="wsl-empty"><LoaderCircle className="spin" size={20} /><strong>{t("Checking Windows WSL")}</strong><span>{t("This is a bounded local capability query.")}</span></div> : platformMessage ? <div className="wsl-empty"><ShieldAlert size={20} /><strong>{t("WSL is unavailable")}</strong><span>{platformMessage}</span></div> : distributions.length === 0 ? <div className="wsl-empty"><TerminalIcon size={20} /><strong>{t("No WSL distribution detected")}</strong><span>{t("Install a distribution in Windows, then refresh this list.")}</span></div> : <div className="wsl-distribution-list" role="listbox" aria-label={t("Installed WSL distributions")}>{distributions.map((distribution) => <button key={distribution} type="button" className="wsl-distribution" role="option" onClick={() => onSelect(distribution)}><TerminalIcon size={16} /><span><strong>{distribution}</strong><small>{t("Launch interactive shell")}</small></span><ExternalLink size={14} /></button>)}</div>}
      </div>
      <div className="quick-connect-footer">
        <span><ShieldCheck size={14} /> {t("No SSH keys, credentials, or personal files are read")}</span>
        <div><button type="button" className="outline-button" onClick={onClose}>{t("Cancel")}</button><button type="button" className="outline-button" onClick={() => void refresh()} disabled={loading}><RefreshCw className={loading ? "spin" : ""} size={14} /> {t("Refresh")}</button></div>
      </div>
    </section>
  </Modal>;
}

function CredentialVaultModal({ portableVaultStatus, onClose, onSave, onDelete, onPortableSave, onPortableDelete }: { portableVaultStatus: PortableVaultStatus | null; onClose: () => void; onSave: (credentialId: string, secret: string) => Promise<void>; onDelete: (credentialId: string) => Promise<void>; onPortableSave: (credentialId: string, secret: string) => Promise<void>; onPortableDelete: (credentialId: string) => Promise<void> }) {
  const portableReady = portableVaultStatus?.unlocked;
  const [credentialId, setCredentialId] = useState("");
  const [secret, setSecret] = useState("");
  const [backend, setBackend] = useState<VaultBackend>(portableReady ? "portable" : "platform");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setSecret("");
    onClose();
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!credentialId.trim() || !secret) return;
    setBusy(true);
    try {
      if (backend === "portable") await onPortableSave(credentialId, secret);
      else await onSave(credentialId, secret);
    } finally {
      setSecret("");
      setBusy(false);
    }
  };

  const show = async () => {
    setError(null);
    try { await showSavedPassword(credentialId); } catch (reason) { setError(t("The password could not be shown: {reason}", { reason: String(reason) })); }
  };

  const remove = async () => {
    const backendLabel = backend === "portable" ? t("encrypted vault") : t("platform vault");
    if (!credentialId.trim() || !await confirmAction(t("Delete credential “{credentialId}” from the {backendLabel}?", { credentialId: credentialId.trim(), backendLabel }))) return;
    setBusy(true);
    try {
      if (backend === "portable") await onPortableDelete(credentialId);
      else await onDelete(credentialId);
    } finally {
      setSecret("");
      setBusy(false);
    }
  };

  return <Modal label={t("Credential vault")} onClose={close}><form className="credential-modal" onSubmit={save}>
    <div className="session-editor-heading"><div><span className="eyebrow">{t("NATIVE SECURITY")}</span><h2>{t("Credential vault")}</h2><p>{t("Passwords stay in native storage. Show password displays one in a system dialog.")}</p></div><button type="button" className="icon-button" aria-label={t("Close credential vault")} onClick={close}><X size={17} /></button></div>
    <PasswordSources />
    <div className="credential-modal-body">
      <h3>{t("Other secrets")}</h3>
      <label>{t("Credential reference")}<input required data-initial-focus value={credentialId} onChange={(event) => setCredentialId(event.target.value)} placeholder="prod-bastion-password" autoComplete="off" /><small>{t("Letters, numbers, dots, dashes, and underscores only.")}</small></label>
      <label>{t("Secret")}<input required type="password" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder={t("Enter only for this explicit save")} autoComplete="new-password" /><small>{t("The field is cleared after the native operation. It is not persisted in app state.")}</small></label>
      <label>{t("Storage backend")}<select value={backend} onChange={(event) => setBackend(event.target.value as VaultBackend)}><option value="platform">{t("Platform secure store")}</option><option value="portable" disabled={!portableReady}>{t("Encrypted vault file{what}", { what: portableReady ? "" : portableVaultStatus?.exists ? t(" (unlock it in Settings)") : t(" (turn it on in Settings)") })}</option></select></label>
    </div>
    <div className="credential-modal-note"><KeyRound size={14} /><span>{t("{what} No vault operation runs until you confirm.", { what: backend === "portable" ? t("Saved in the encrypted vault file. Unlock it in Settings before connecting.") : t("Uses macOS Keychain, Windows Credential Manager, or Linux Secret Service through Rust.") })}</span></div>
    {error && <div className="connect-error-inline" role="alert">{error}</div>}
    <div className="session-editor-footer"><button type="button" className="outline-button danger-button" onClick={() => void remove()} disabled={busy || !credentialId.trim() || (backend === "portable" && !portableReady)}><Trash2 size={14} /> {t("Delete reference")}</button><div><button type="button" className="outline-button" onClick={() => void show()} disabled={busy || !credentialId.trim()}><Eye size={14} /> {t("Show password")}</button><button type="button" className="outline-button" onClick={close} disabled={busy}>{t("Cancel")}</button><button type="submit" className="primary-button" disabled={busy || !credentialId.trim() || !secret || (backend === "portable" && !portableReady)}>{busy ? t("Saving…") : t("Save secret")}</button></div></div>
  </form></Modal>;
}

function newSnippetRecord(): SnippetRecord {
  return { id: crypto.randomUUID(), title: "", description: "", command: "", tags: [], variables: [] };
}

function snippetVariables(command: string): string[] {
  return [...new Set([...command.matchAll(/\$\{([A-Za-z][A-Za-z0-9_]*)\}/g)].map((match) => match[1]))];
}

function renderSnippetCommand(command: string, values: Record<string, string>): string {
  return command.replace(/\$\{([A-Za-z][A-Za-z0-9_]*)\}/g, (match, name: string) => values[name] === undefined ? match : values[name]);
}

function SnippetsModal({ snippets, onClose, onSave, onDelete, onCopy }: { snippets: SnippetRecord[]; onClose: () => void; onSave: (snippet: SnippetRecord) => Promise<void>; onDelete: (snippet: SnippetRecord) => Promise<void>; onCopy: (command: string) => Promise<void> }) {
  const [selectedId, setSelectedId] = useState<string | null>(snippets[0]?.id ?? null);
  const [draft, setDraft] = useState<SnippetRecord>(() => newSnippetRecord());
  const selected = snippets.find((snippet) => snippet.id === selectedId);
  const active = selected ?? draft;

  const save = async (snippet: SnippetRecord) => {
    await onSave(snippet);
    setSelectedId(snippet.id);
    setDraft(snippet);
  };

  const remove = async () => {
    if (!selected) return;
    await onDelete(selected);
    setSelectedId(null);
    setDraft(newSnippetRecord());
  };

  return <Modal label={t("Command snippets")} onClose={onClose}><section className="snippets-modal">
    <div className="session-editor-heading"><div><span className="eyebrow">{t("COMMAND LIBRARY")}</span><h2>{t("Snippets")}</h2><p>{t("Preview, edit, then copy for a deliberate manual paste. Nothing runs automatically.")}</p></div><button type="button" className="icon-button" aria-label={t("Close snippets")} onClick={onClose}><X size={17} /></button></div>
    <div className="snippet-layout">
      <aside className="snippet-list" aria-label={t("Saved snippets")}><div className="snippet-list-heading"><span>{t("{count} saved", { count: snippets.length })}</span><button type="button" className="outline-button" onClick={() => { setSelectedId(null); setDraft(newSnippetRecord()); }}><Plus size={13} /> {t("New")}</button></div>{snippets.length === 0 ? <p className="snippet-empty">{t("No snippets yet. Start with a safe, reviewable command.")}</p> : snippets.map((snippet) => <button type="button" key={snippet.id} className={`snippet-list-item ${snippet.id === selectedId ? "selected" : ""}`} onClick={() => setSelectedId(snippet.id)}><strong>{snippet.title || t("Untitled snippet")}</strong><small>{snippet.tags.join(" · ") || t("No tags")}</small></button>)}</aside>
      <SnippetForm key={active.id} snippet={active} isNew={!selected} onSave={save} onDelete={remove} onCopy={onCopy} />
    </div>
  </section></Modal>;
}

function newMacroRecord(): MacroRecord {
  return { id: crypto.randomUUID(), title: "", description: "", tags: [], actions: [], approval: "beforeRun" };
}

function newMacroAction(kind: MacroAction["kind"]): MacroAction {
  if (kind === "sendText") return { kind, text: "" };
  if (kind === "wait") return { kind, milliseconds: 250 };
  if (kind === "sendKey") return { kind, key: "enter" };
  if (kind === "executeCommand") return { kind, command: "" };
  if (kind === "openSession") return { kind, sessionId: "" };
  return { kind, workspaceId: "" };
}

function macroActionSummary(action: MacroAction): string {
  if (action.kind === "sendText") return t("Send text · {text}", { text: action.text.trim() || t("empty") });
  if (action.kind === "executeCommand") return t("Execute command · {command}", { command: action.command.trim() || t("empty") });
  if (action.kind === "wait") return t("Wait · {milliseconds} ms", { milliseconds: action.milliseconds });
  if (action.kind === "sendKey") return t("Send key · {key}", { key: action.key });
  if (action.kind === "openSession") return t("Open saved session");
  return t("Switch workspace");
}

function MacrosModal({ initialDraft, macros, terminals, savedSessions, guardOf, onClose, onSave, onDelete, onRun }: { initialDraft?: MacroRecord; macros: MacroRecord[]; terminals: WorkspaceTerminal[]; savedSessions: SavedSession[]; guardOf: (id: string) => Environment | undefined; onClose: () => void; onSave: (record: MacroRecord) => Promise<void>; onDelete: (record: MacroRecord) => Promise<void>; onRun: (record: MacroRecord, targetIds: string[]) => Promise<void> }) {
  const [selectedId, setSelectedId] = useState<string | null>(initialDraft ? null : macros[0]?.id ?? null);
  const [draft, setDraft] = useState<MacroRecord>(() => initialDraft ?? newMacroRecord());
  const [targetIds, setTargetIds] = useState<string[]>(() => terminals.filter((terminal) => terminal.status === "connected" && hasTerminal(terminal.remoteProtocol) && !guardOf(terminal.id)).map((terminal) => terminal.id));
  const selected = macros.find((record) => record.id === selectedId);
  const active = selected ?? draft;

  const save = async (record: MacroRecord) => {
    await onSave(record);
    setSelectedId(record.id);
    setDraft(record);
  };

  const remove = async () => {
    if (!selected) return;
    await onDelete(selected);
    setSelectedId(null);
    setDraft(newMacroRecord());
  };

  const readyTerminals = terminals.filter((terminal) => terminal.status === "connected" && hasTerminal(terminal.remoteProtocol));

  return <Modal label={t("Terminal macros")} onClose={onClose}><section className="macros-modal">
    <div className="session-editor-heading"><div><span className="eyebrow">{t("OPERATOR AUTOMATION")}</span><h2>{t("Macros")}</h2><p>{t("Run only after review and confirmation. Actions are bounded, visible, and cancellable.")}</p></div><button type="button" className="icon-button" aria-label={t("Close macros")} onClick={onClose}><X size={17} /></button></div>
    <div className="macro-layout">
      <aside className="macro-list" aria-label={t("Saved macros")}><div className="snippet-list-heading"><span>{t("{count} saved", { count: macros.length })}</span><button type="button" className="outline-button" onClick={() => { setSelectedId(null); setDraft(newMacroRecord()); }}><Plus size={13} /> {t("New")}</button></div>{macros.length === 0 ? <p className="snippet-empty">{t("No macros yet. Save a small, reviewable sequence.")}</p> : macros.map((record) => <button type="button" key={record.id} className={`snippet-list-item ${record.id === selectedId ? "selected" : ""}`} onClick={() => setSelectedId(record.id)}><strong>{record.title || t("Untitled macro")}</strong><small>{tn(record.actions.length, "{n} action · {tags}", "{n} actions · {tags}", { tags: record.tags.join(" · ") || t("No tags") })}</small></button>)}</aside>
      <MacroEditor key={active.id} record={active} isNew={!selected} savedSessions={savedSessions} terminals={terminals} targets={targetIds} readyTerminals={readyTerminals} onTargetsChange={setTargetIds} onSave={save} onDelete={remove} onRun={(record) => void onRun(record, targetIds)} />
    </div>
  </section></Modal>;
}

function MacroEditor({ record, isNew, savedSessions, terminals, targets, readyTerminals, onTargetsChange, onSave, onDelete, onRun }: { record: MacroRecord; isNew: boolean; savedSessions: SavedSession[]; terminals: WorkspaceTerminal[]; targets: string[]; readyTerminals: WorkspaceTerminal[]; onTargetsChange: (ids: string[]) => void; onSave: (record: MacroRecord) => Promise<void>; onDelete: () => Promise<void>; onRun: (record: MacroRecord) => void }) {
  const [title, setTitle] = useState(record.title);
  const [description, setDescription] = useState(record.description);
  const [tags, setTags] = useState(record.tags.join(", "));
  const [actions, setActions] = useState<MacroAction[]>(record.actions);
  const [approval, setApproval] = useState<MacroApprovalPolicy>(record.approval ?? "beforeRun");

  const updateAction = (index: number, action: MacroAction) => setActions((current) => current.map((item, itemIndex) => itemIndex === index ? action : item));
  const addAction = (kind: MacroAction["kind"]) => setActions((current) => appendMacroAction(current, newMacroAction(kind)));
  const actionLimitReached = actions.length >= MAX_MACRO_ACTIONS;
  const removeAction = (index: number) => setActions((current) => current.filter((_, itemIndex) => itemIndex !== index));
  const buildRecord = (): MacroRecord => ({ id: record.id, title: title.trim(), description: description.trim(), tags: [...new Set(tags.split(",").map((tag) => tag.trim()).filter(Boolean))], actions, approval });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onSave(buildRecord());
  };
  const current = buildRecord();
  const hasSessionActions = actions.some((action) => action.kind === "openSession" || action.kind === "switchWorkspace");

  return <form className="macro-form" onSubmit={submit}><div className="snippet-form-heading"><div><span className="settings-section-label">{isNew ? t("New macro") : t("Edit macro")}</span><strong>{title.trim() || t("Untitled macro")}</strong></div>{!isNew && <button type="button" className="session-action danger" onClick={() => void onDelete()} aria-label={t("Delete macro")} title={t("Delete macro")}><Trash2 size={14} /></button>}</div>
    <label>{t("Title")}<input required value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t("Restart service safely")} /></label>
    <label>{t("Description")}<textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t("What this sequence does")} rows={2} /></label>
    <label>{t("Tags")}<input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="ops, maintenance" /></label>
    <label>{t("Approval policy")}<select value={approval} onChange={(event) => setApproval(event.target.value as MacroApprovalPolicy)}><option value="beforeRun">{t("Confirm before run")}</option><option value="eachAction">{t("Confirm every action")}</option></select><small>{approval === "eachAction" ? t("A second confirmation appears before each action; cancelling stops the sequence.") : t("One explicit confirmation appears before the visible, cancellable sequence.")}</small></label>
    <div className="macro-actions-heading"><span>{t("Actions · {count}/{limit}", { count: actions.length, limit: MAX_MACRO_ACTIONS })}</span><small>{t("Each step runs in order and can be cancelled.")}</small></div>
    <div className="macro-actions-list">{actions.length === 0 && <div className="macro-empty">{t("Add a typed action below. Saving or running an empty macro is blocked.")}</div>}{actions.map((action, index) => <MacroActionRow key={`${index}-${action.kind}`} index={index} action={action} savedSessions={savedSessions} terminals={terminals} onChange={updateAction} onRemove={removeAction} />)}</div>
    <div className="macro-add-actions"><button type="button" className="outline-button" onClick={() => addAction("sendText")} disabled={actionLimitReached}><Plus size={13} /> {t("Text")}</button><button type="button" className="outline-button" onClick={() => addAction("executeCommand")} disabled={actionLimitReached}><Plus size={13} /> {t("Command")}</button><button type="button" className="outline-button" onClick={() => addAction("sendKey")} disabled={actionLimitReached}><Plus size={13} /> {t("Keystroke")}</button><button type="button" className="outline-button" onClick={() => addAction("wait")} disabled={actionLimitReached}><Plus size={13} /> {t("Wait")}</button><button type="button" className="outline-button" onClick={() => addAction("openSession")} disabled={actionLimitReached}><Plus size={13} /> {t("Open")}</button><button type="button" className="outline-button" onClick={() => addAction("switchWorkspace")} disabled={actionLimitReached}><Plus size={13} /> {t("Switch terminal")}</button></div>
    <div className="macro-targets"><div className="macro-targets-heading"><span>{t("Explicit targets")}</span><small>{t("{count} ready · {count2} selected", { count: readyTerminals.length, count2: targets.length })}</small></div>{readyTerminals.length === 0 ? <p>{t("No connected terminal is ready for a macro run.")}</p> : readyTerminals.map((terminal) => <label key={terminal.id} className="macro-target"><input type="checkbox" checked={targets.includes(terminal.id)} onChange={() => onTargetsChange(targets.includes(terminal.id) ? targets.filter((id) => id !== terminal.id) : [...targets, terminal.id])} /><span>{terminal.label}</span><small>{terminal.remoteHost ?? t("local")}</small></label>)}</div>
    <div className="macro-safety"><ShieldAlert size={14} /><span>{hasSessionActions ? t("This macro can change session focus or open a saved session; confirmation is required at run time.") : t("Do not put passwords, tokens, or private keys in macro text. MobaRust never logs macro contents.")}</span></div>
    <div className="snippet-form-footer"><span><ShieldCheck size={13} /> {t("Review + confirm before run")}</span><div><button type="button" className="outline-button" onClick={() => onRun(current)} disabled={actions.length === 0 || targets.length === 0}><Play size={13} /> {t("Run on selected")}</button><button type="submit" className="primary-button" disabled={actions.length === 0}><CheckCircle2 size={14} /> {t("Save macro")}</button></div></div>
  </form>;
}

function MacroActionRow({ index, action, savedSessions, terminals, onChange, onRemove }: { index: number; action: MacroAction; savedSessions: SavedSession[]; terminals: WorkspaceTerminal[]; onChange: (index: number, action: MacroAction) => void; onRemove: (index: number) => void }) {
  return <div className="macro-action-row"><div className="macro-action-row-heading"><span>{String(index + 1).padStart(2, "0")} · {macroActionSummary(action)}</span><button type="button" className="session-action danger" onClick={() => onRemove(index)} aria-label={t("Remove action {index}", { index: index + 1 })} title={t("Remove action")}><Trash2 size={13} /></button></div><label>{t("Type")}<select value={action.kind} onChange={(event) => onChange(index, newMacroAction(event.target.value as MacroAction["kind"]))}><option value="sendText">{t("Send text")}</option><option value="executeCommand">{t("Execute command")}</option><option value="sendKey">{t("Send key")}</option><option value="wait">{t("Wait")}</option><option value="openSession">{t("Open saved session")}</option><option value="switchWorkspace">{t("Switch workspace")}</option></select></label>{action.kind === "sendText" && <label>{t("Text")}<textarea value={action.text} onChange={(event) => onChange(index, { kind: "sendText", text: event.target.value })} rows={2} placeholder={t("Text sent exactly as entered")} /></label>}{action.kind === "executeCommand" && <label>{t("Command")}<textarea value={action.command} onChange={(event) => onChange(index, { kind: "executeCommand", command: event.target.value })} rows={2} placeholder="systemctl status app" /></label>}{action.kind === "sendKey" && <label>{t("Keystroke")}<select value={action.key} onChange={(event) => onChange(index, { kind: "sendKey", key: event.target.value as MacroKey })}><option value="enter">Enter</option><option value="escape">Escape</option><option value="tab">Tab</option><option value="backspace">Backspace</option><option value="ctrlC">{t("Ctrl+C")}</option><option value="ctrlD">{t("Ctrl+D")}</option><option value="arrowUp">{t("Arrow up")}</option><option value="arrowDown">{t("Arrow down")}</option><option value="arrowLeft">{t("Arrow left")}</option><option value="arrowRight">{t("Arrow right")}</option></select></label>}{action.kind === "wait" && <label>{t("Milliseconds")}<input type="number" min="1" max="300000" value={action.milliseconds} onChange={(event) => onChange(index, { kind: "wait", milliseconds: Number(event.target.value) })} /></label>}{action.kind === "openSession" && <label>{t("Saved session")}<select value={action.sessionId} onChange={(event) => onChange(index, { kind: "openSession", sessionId: event.target.value })}><option value="">{t("Select a saved session")}</option>{savedSessions.map((session) => <option key={session.id} value={session.id}>{session.name} · {session.protocol}</option>)}</select></label>}{action.kind === "switchWorkspace" && <label>{t("Workspace")}<select value={action.workspaceId} onChange={(event) => onChange(index, { kind: "switchWorkspace", workspaceId: event.target.value })}><option value="">{t("Select a workspace")}</option>{terminals.map((terminal) => <option key={terminal.id} value={terminal.id}>{terminal.label}</option>)}</select></label>}</div>;
}

function BroadcastModal({ terminals, selectedIds, guardOf, onClose, onToggle, onEnable }: {
  terminals: WorkspaceTerminal[];
  selectedIds: string[];
  onClose: () => void;
  /** The environment of a terminal that is only chosen by hand, one by one. */
  guardOf: (id: string) => Environment | undefined;
  onToggle: (id: string) => void;
  onEnable: () => Promise<string | void>;
}) {
  const [enableError, setEnableError] = useState<string | null>(null);
  const ready = new Set(terminals.filter(({ status, remoteProtocol }) => status === "connected" && hasTerminal(remoteProtocol)).map(({ id }) => id));
  const firstReady = ready.values().next().value;
  const targetLabels = broadcastTargetLabels(terminals);
  const canEnable = selectedIds.length > 0 && selectedIds.every((id) => ready.has(id));
  return <Modal label={t("Broadcast input")} onClose={onClose}>
    <form className="broadcast-modal" onSubmit={(event) => { event.preventDefault(); if (canEnable) void onEnable().then((problem) => setEnableError(problem ?? null)); }}>
      <div className="session-editor-heading">
        <div><h2>{t("Broadcast input")}</h2><p>{t("Space picks a terminal, the arrows move, Enter starts.")}</p></div>
        <button type="button" className="icon-button" aria-label={t("Close broadcast settings")} onClick={onClose}><X size={17} /></button>
      </div>
      <div className="broadcast-warning"><ShieldAlert size={17} /><div>
        <strong>{t("All selected terminals receive the same input.")}</strong>
        <span>{t("Press Esc at any time to stop broadcast.")}</span>
      </div></div>
      <div className="macro-targets-heading"><span>{t("{count} of {size} selected", { count: selectedIds.length, size: ready.size })}</span><button type="button" className="outline-button" onClick={() => { setEnableError(null); terminals.forEach(({ id, remoteProtocol }) => { if (ready.has(id) && remoteProtocol && !guardOf(id) && !selectedIds.includes(id)) onToggle(id); }); }}>{t("Select all servers")}</button></div>
      <div className="broadcast-target-list" onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const boxes = [...event.currentTarget.querySelectorAll<HTMLInputElement>("input:enabled")];
        const index = boxes.findIndex((box) => box === event.target);
        boxes[(index + (event.key === "ArrowDown" ? 1 : boxes.length - 1)) % boxes.length]?.focus();
      }}>{terminals.map((terminal) => {
        const isReady = ready.has(terminal.id);
        const checked = selectedIds.includes(terminal.id);
        return <label className={`macro-target ${isReady ? "" : "disabled"}`} key={terminal.id}>
          <input type="checkbox" data-initial-focus={terminal.id === firstReady || undefined} disabled={!isReady && !checked} checked={checked} onChange={() => { setEnableError(null); onToggle(terminal.id); }} />
          <span title={targetLabels.get(terminal.id)}>{targetLabels.get(terminal.id)} {guardOf(terminal.id) && <EnvironmentLabel environment={guardOf(terminal.id)!} />}</span>
          <small>{isReady ? (terminal.remoteHost ?? t("Local shell")) : terminal.remoteProtocol === "ftp" ? t("Files only") : terminal.remoteProtocol === "web" ? t("Web page") : !hasTerminal(terminal.remoteProtocol) ? t("Remote desktop") : terminal.status}</small>
        </label>;
      })}</div>
      <div className="session-editor-footer">
        <span className="remote-editor-safety" role={enableError ? "alert" : undefined}><ShieldCheck size={13} /> {enableError ?? (selectedIds.some((id) => !ready.has(id)) ? t("Remove disconnected targets to begin.") : t("Input starts when you enable broadcast."))}</span>
        <div><button type="button" className="outline-button" onClick={onClose}>{t("Cancel")}</button><button type="submit" className="primary-button" disabled={!canEnable}><Radio size={14} /> {t("Enable broadcast")}</button></div>
      </div>
    </form>
  </Modal>;
}

function SnippetForm({ snippet, isNew, onSave, onDelete, onCopy }: { snippet: SnippetRecord; isNew: boolean; onSave: (snippet: SnippetRecord) => Promise<void>; onDelete: () => Promise<void>; onCopy: (command: string) => Promise<void> }) {
  const [title, setTitle] = useState(snippet.title);
  const [description, setDescription] = useState(snippet.description);
  const [command, setCommand] = useState(snippet.command);
  const [tags, setTags] = useState(snippet.tags.join(", "));
  const [variables, setVariables] = useState(snippet.variables.join(", "));
  const [values, setValues] = useState<Record<string, string>>({});
  const detectedVariables = [...new Set([...variables.split(",").map((value) => value.trim()).filter(Boolean), ...snippetVariables(command)])];
  const rendered = renderSnippetCommand(command, values);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void onSave({
      id: snippet.id,
      title: title.trim(),
      description: description.trim(),
      command,
      tags: [...new Set(tags.split(",").map((tag) => tag.trim()).filter(Boolean))],
      variables: [...new Set(detectedVariables)],
    });
  };

  return <form className="snippet-form" onSubmit={submit}><div className="snippet-form-heading"><div><span className="settings-section-label">{isNew ? t("New snippet") : t("Edit snippet")}</span><strong>{title.trim() || t("Untitled snippet")}</strong></div>{!isNew && <button type="button" className="session-action danger" onClick={() => void onDelete()} aria-label={t("Delete snippet")} title={t("Delete snippet")}><Trash2 size={14} /></button>}</div>
    <label>{t("Title")}<input required value={title} onChange={(event) => setTitle(event.target.value)} placeholder={t("Restart service")} /></label>
    <label>{t("Description")}<textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder={t("What this command is for")} rows={2} /></label>
    <label>{t("Command")}<textarea required value={command} onChange={(event) => setCommand(event.target.value)} placeholder="docker restart ${service}" rows={5} /></label>
    <div className="snippet-form-row"><label>{t("Tags")}<input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="docker, ops" /></label><label>{t("Variables")}<input value={variables} onChange={(event) => setVariables(event.target.value)} placeholder="service, host" /><small>{t("Detected placeholders are included automatically.")}</small></label></div>
    <div className="snippet-preview"><div className="snippet-preview-heading"><span>{t("Preview")}</span><small>{tn(detectedVariables.length, "{n} variable", "{n} variables")}</small></div>{detectedVariables.length > 0 && <div className="snippet-variable-grid">{detectedVariables.map((variable) => <label key={variable}>{variable}<input value={values[variable] ?? ""} onChange={(event) => setValues((current) => ({ ...current, [variable]: event.target.value }))} placeholder={t("Value for {variable}", { variable })} /></label>)}</div>}<pre>{rendered || t("Your command preview will appear here.")}</pre></div>
    <div className="snippet-form-footer"><span><ShieldCheck size={13} /> {t("Manual review required")}</span><div><button type="button" className="outline-button" onClick={() => void onCopy(rendered)} disabled={!rendered.trim()}>{t("Copy rendered")}</button><button type="submit" className="primary-button"><CheckCircle2 size={14} /> {t("Save snippet")}</button></div></div>
  </form>;
}

export default App;
