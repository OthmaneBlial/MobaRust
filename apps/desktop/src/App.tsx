import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ClipboardEvent as ReactClipboardEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type UIEvent as ReactUIEvent, type WheelEvent as ReactWheelEvent } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { RemoteFramebufferQueue } from "./remote-desktop-framebuffer";
import { emit, listen, type Event as TauriEvent, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview, type DragDropEvent } from "@tauri-apps/api/webview";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal, type ITheme } from "@xterm/xterm";
import {
  experimentalDesktopTargetError,
} from "./connection-safety";
import { parseQuickConnectUri } from "./connection-uri";
import { applyRemoteEditorInput, highlightRemoteCode, remoteEditorLanguage, remoteEditorSaveNotice, reloadRemoteEditorDocument, type RemoteEditorLanguage } from "./remote-editor";
import {
  changeCase, convertLineEnding, detectLineEnding, findMatches, indentLines, leadingSpacesToTabs, lineOfOffset, lineStartOffset,
  markWhitespace, nextMatchIndex, outdentLines, previousMatchIndex, replaceMatches, sortLines, tabsToSpaces, transformRegion,
  trimTrailingWhitespace, uniqueLines, type LineEnding,
} from "./remote-editor-tools";
import { EditorMenu, type EditorMenuEntry } from "./RemoteEditorMenu";
import {
  parseRemoteDesktopProfile,
  remoteDesktopCanResize,
  remoteDesktopCanReceiveClipboard,
  remoteDesktopCanSendClipboard,
} from "./remote-desktop-profile";
import { formatSessionEnvironment, parseSessionEnvironment } from "./session-environment";
import { createTerminalHttpLinkProvider } from "./terminal-links";
import { shouldConfirmTerminalPaste } from "./terminal-paste";
import { approveTerminalPaste, listenTerminalInput, prepareTerminalPaste, settleTerminalWrites, TerminalInputQueue } from "./terminal-input";
import { sanitizeTerminalTitle } from "./terminal-title";
import { terminalBufferText } from "./terminal-output";
import { terminalFontSizeAfterZoom } from "./terminal-zoom";
import { focusConnectedTerminal } from "./terminal-focus";
import { formatShortcut, matchesShortcut, usesMacShortcuts, fixedShortcuts, matchesTerminalShortcut } from "./keyboard-shortcuts";
import { createSshAuthHandler, type SshAuthEvent } from "./ssh-authentication";
import { requestFromSavedSession, type SavedAuth, type SavedSession, type SshConnectRequest } from "./connection-requests";
import { ForwardList } from "./ForwardFields";
import { forwardKey, isOpen, type PortForward, type SavedTunnel } from "./forwards";
import type { ManagedItem } from "./ManagedItems";
import { PasswordPicker, PasswordSources } from "./PasswordPicker";
import { TunnelEditor, type TunnelDraft } from "./TunnelEditor";
import { TunnelsView } from "./TunnelsView";
import { useTunnels } from "./tunnels";
import { asLanguage, LANGUAGE_PREF, LANGUAGES, savedLanguage, shownLanguage, type Language } from "./languages";
import { UPDATE_CHECK_PREF, UpdateNotice } from "./UpdateNotice";
import { RELEASES } from "./updates";
import { retainOperationHistory } from "./operation-history";
import { findLayoutPath, layoutTerminalIds, neighborPane, paneBounds, removeLayoutNode, replaceLayoutNode, resizePane, swapWithNextPane, updateLayoutRatio, type ArrowDirection, type SplitPath, type TerminalLayoutNode } from "./terminal-layout";
import { chooseOverwrite, confirmAction, confirmSessionStartup, promptText } from "./text-prompt";
import { remoteSessionCloseError, remoteSessionCloseStatus, remoteSessionStateError, sanitizeTerminalErrorDetail } from "./terminal-session-close";
import { cachedTheme, terminalAppearanceFromPrefs, terminalFonts, terminalPaletteLabels, terminalThemes, type ColorTheme, type TerminalAppearance } from "./theme";
import { boundedRemoteDesktopSize, enqueueRemoteDesktopPointer, mapRemoteDesktopPoint, remoteDesktopKeyCode, remoteDesktopKeyState, remoteDesktopPointerPoint, remoteDesktopSizeChanged, type RemoteDesktopPointerQueueItem, type RemoteDesktopPoint, type RemoteDesktopSize } from "./remote-desktop-input";
import { isRemoteMonitorRefreshInterval, REMOTE_MONITOR_REFRESH_INTERVALS } from "./remote-monitor";
import { remoteChildPath, remoteParentPath } from "./remote-path";
import { fileBadge, isSafeToOpen, opensAsText } from "./file-types";
import { TerminalContextMenu } from "./TerminalContextMenu";
import { cleanHighlightWords, highlightSettingsFromPrefs, type HighlightSettings, type SyntaxMode } from "./terminal-syntax";
import { attachTerminalHighlighter } from "./terminal-highlighter";
import { HighlightSettingsFields } from "./HighlightSettingsFields";
import { ExportSessionsDialog, type ExportChoice } from "./ExportSessionsDialog";
import { stripUsernames } from "./export-options";
import { ConnectFailureDialog, ErrorDialog } from "./ConnectFailureDialog";
import { CredentialPromptDialog, type CredentialAnswer, type CredentialAskSpec } from "./CredentialPromptDialog";
import { classifyConnectFailure, expectedFingerprintFor, isUserCancellation, keyMismatchesTrustedHop, type ConnectFailureInfo } from "./connect-failure";
import { FolderEditModal, FolderGlyph, type FolderEditResult } from "./FolderEditModal";
import { parseFolderStyles, renameKeys, renameList, renamedPath, type FolderStyles } from "./folder-style";
import { quoteRemotePromptPath } from "./remote-prompt";
import { dropHitsPanel, MAX_DROPPED_UPLOADS, normalizeDroppedUploadPaths } from "./transfer-input";
import desktopPackage from "../package.json";
import { broadcastTargetLabels, clampSidebarWidth, clampSftpDockWidth, folderTree, inAnyFolder, inFolder, normalizeFolder, pushClosed, readUiPref, resolveGroupName, runBounded, sshSessionIdsByFolder, writeUiPref, groupHue, MAX_PINNED_GROUPS, parsePinnedGroups, parseRestoredTabs, SFTP_DOCK_DEFAULT, SFTP_DOCK_MAX, SFTP_DOCK_MIN, parseSessionAccents, sessionAccentOptions, type SessionAccent, preapproveStartup, proxyApproval, startupPreapproved } from "./workspace-layout";
import { SessionImportDialog } from "./SessionImportDialog";
import { ProxyFields } from "./ProxyFields";
import { SshSwitches } from "./SshSwitches";
import { proxyDraft, proxyFromDraft, proxyProgram, type SshOptions } from "./ssh-options";
import { Modal } from "./Modal";
import { ToolsModal, type ToolTab } from "./ToolsModal";
import {
  preserveRemoteDesktopError,
  REMOTE_DESKTOP_FALLBACK_ERROR,
} from "./remote-desktop-errors";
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
import { hostKeyOwner, hostKeyQuestion, pinObservedHostKey } from "./host-key-trust";
import { acceptNetworkDiagnosticEvent, acceptNetworkDiagnosticResponse, beginNetworkDiagnostic, failNetworkDiagnosticStart, requestNetworkDiagnosticCancel, takePendingNetworkDiagnosticCancel, type NetworkDiagnosticRun } from "./network-diagnostic-lifecycle";
import {
  Activity,
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CircleX,
  Command,
  Copy,
  Download,
  FileText,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  FolderUp,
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
  PanelLeftOpen,
  Pin,
  PanelRight,
  Pencil,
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
  ShipWheel,
  Star,
  Square,
  Sun,
  Terminal as TerminalIcon,
  Trash2,
  Upload,
  ArrowUp,
  X,
  type LucideIcon,
} from "lucide-react";
import { ArrowLeftToLine, SquarePen, TextCursorInput } from "lucide-react";
import { PublicIpBadge } from "./PublicIpBadge";
import { Binary, GitCompare, KeySquare, PinOff, Power, Radar, ScrollText, Zap } from "lucide-react";
import { parsePinnedTools, togglePinnedTool, type ToolId } from "./tool-pins";
import { normalizeWebUrl, type WebBookmark } from "./web-bookmarks";
import { addWebBookmark, useWebBookmarks } from "./use-web-bookmarks";
import { WebTabPane } from "./WebTabPane";
import { WebSessionDialog } from "./WebSessionDialog";
import { KubeSessionDialog, type KubeDraft } from "./KubeSessionDialog";
import { KubeSwitcher } from "./KubeSwitcher";
import { SessionTypeIcon } from "./SessionTypeIcon";
import { ftpRequestFrom, NEW_FTP, openFtp, withCertificate, type FtpConnectRequest, type FtpForm } from "./ftp-session";
import { FtpFields, FtpPane } from "./FtpSession";
import { SessionTypeBar, type NewSessionType } from "./SessionTypeBar";
import { WslSessionDialog, type WslDraft } from "./WslSessionDialog";
import { wslDetails, wslEnvironment } from "./wsl-session";
import { CTRL_ALT_DEL, isFingerprint, isSwitch, parseHostMap, rejectedCertificate, remoteDesktopScale, shortFingerprint, withHost, type RemoteCursor } from "./remote-desktop-session";
import { kubeconfigOfTab, kubeDetails, kubeEnvironment, otherVariables } from "./kube-session";
import { DETACH_STORAGE_PREFIX, detachKey, TERMINAL_LOOK_EVENT, type DetachedInfo, type TerminalLook } from "./detached-info";
import { forgetTabsForRestart, keepTabsForRestart, TABS_FROM_RESTART } from "./restart";

type View = "terminal" | "files" | "tunnels" | "monitor" | "diagnostics" | "transfers" | "audit";

type AppSettings = {
  general: {
    theme: "dark" | "light" | "system";
    confirmMultilinePaste: boolean;
  };
  appearance: {
    fontSize: number;
  };
  terminal: {
    scrollbackLines: number;
    cursorBlink: boolean;
    copyOnSelect: boolean;
  };
  keyboard: {
    newTerminal: string;
    quickConnect: string;
    commandPalette: string;
    closeTab: string;
    nextTab: string;
    previousTab: string;
    splitRight: string;
    splitDown: string;
    focusPane: string;
    searchTerminal: string;
    toggleSidebar: string;
    openMacros: string;
    emergencyBroadcastDisable: string;
  };
  ssh: {
    reconnectEnabled: boolean;
    reconnectAttempts: number;
    connectTimeoutMs: number;
  };
  network: {
    diagnosticTimeoutMs: number;
    scanConcurrency: number;
  };
  /** Saved by their own command; the settings window never changes them. */
  tunnels?: SavedTunnel[];
};

type PortableVaultStatus = {
  enabled: boolean;
  unlocked: boolean;
  exists: boolean;
  path: string;
};

type VaultBackend = "platform" | "portable";

const defaultSettings: AppSettings = {
  general: { theme: "dark", confirmMultilinePaste: true },
  appearance: { fontSize: 13 },
  terminal: { scrollbackLines: 5000, cursorBlink: true, copyOnSelect: false },
  keyboard: {
    newTerminal: "Mod+N",
    quickConnect: "Mod+K",
    commandPalette: "Mod+Shift+P",
    closeTab: "Mod+W",
    nextTab: "Ctrl+Tab",
    previousTab: "Ctrl+Shift+Tab",
    splitRight: "Mod+Shift+ArrowRight",
    splitDown: "Mod+Shift+ArrowDown",
    focusPane: "Mod+1",
    searchTerminal: "Mod+F",
    toggleSidebar: "Mod+Shift+B",
    openMacros: "Mod+Shift+M",
    emergencyBroadcastDisable: "Escape",
  },
  ssh: { reconnectEnabled: true, reconnectAttempts: 3, connectTimeoutMs: 12000 },
  network: { diagnosticTimeoutMs: 1500, scanConcurrency: 32 },
};

type TerminalOutputEvent = {
  terminalId: string;
  data: string;
};

type TerminalClosedEvent = {
  terminalId: string;
  reason?: string;
};

type TerminalStatus = "starting" | "connected" | "reconnecting" | "closed" | "error";

type DesktopProtocol = "rdp" | "vnc";

type RemoteDesktopConnectRequest = {
  protocol: DesktopProtocol;
  host: string;
  port: number;
  username: string;
  domain?: string;
  gatewayEndpoint?: string;
  gatewayUsername?: string;
  gatewayCredentialId?: string;
  credentialId?: string;
  width: number;
  height: number;
  colorDepth: number;
  audioEnabled: boolean;
  clipboardEnabled: boolean;
  vncQuality: "balanced" | "low-latency" | "low-bandwidth";
  allowInsecureVnc: boolean;
  /** RDP only: SHA-256 of a certificate the user approved although no authority signed it. */
  trustedCertificate?: string;
  desktopScale?: number;
  reconnectEnabled: boolean;
  reconnectAttempts: number;
};

type RemoteDesktopConnectResponse = {
  sessionId: string;
  protocol: DesktopProtocol;
  host: string;
};

type RemoteDesktopCapabilities = {
  protocol: DesktopProtocol;
  clipboard: boolean;
  audio: boolean;
  serverResize: boolean;
  localScaling: boolean;
  gateway: boolean;
  transportEncrypted: boolean;
  colorDepths: number[];
};

type RemoteDesktopEvent =
    | { event: "hello"; payload: { version: number } }
    | { event: "capabilities"; payload: { capabilities: RemoteDesktopCapabilities } }
    | { event: "state"; payload: { state: "created" | "starting" | "ready" | "active" | "reconnecting" | "stopping" | "stopped" | "crashed" | "failed" } }
    | { event: "framebuffer"; payload: { width: number; height: number; generation: number } }
    | { event: "clipboard"; payload: { text: string } }
    | { event: "cursor"; payload: { shape: RemoteCursor } }
    | { event: "diagnostic"; payload: { level: string; message: string } };


type SshSessionEvent = {
  terminalId: string;
  state: "reconnecting" | "connected" | "failed" | "disconnected";
  attempt: number;
  error?: string | null;
};

type SshX11Event = {
  terminalId: string;
  state: "failed" | "disconnected";
  error?: string | null;
};

type TelnetSessionEvent = {
  terminalId: string;
  state: "connected" | "reconnecting" | "disconnected" | "failed";
  error?: string | null;
};

type SerialSessionEvent = {
  terminalId: string;
  state: "connected" | "reconnecting" | "disconnected" | "failed";
  error?: string | null;
};

type TerminalPasteSource = string | (() => Promise<string>);
type TerminalPreferences = TerminalAppearance & { rightClickPaste: boolean; highlight: HighlightSettings };

type TerminalViewportProps = {
  detached: boolean;
  label: string;
  theme: ITheme;
  workspaceId: string;
  instanceKey: number;
  remoteSessionId: string | null;
  remoteProtocol: "ssh" | "mosh" | "telnet" | "serial" | "ftp" | DesktopProtocol | null;
  localTarget: LocalTerminalTarget;
  remoteDesktopRequest?: RemoteDesktopConnectRequest | null;
  fontSize: number;
  fontFamily: string;
  scrollbackLines: number;
  cursorBlink: boolean;
  copyOnSelect: boolean;
  confirmMultilinePaste: boolean;
  rightClickPaste: boolean;
  highlight: HighlightSettings;
  onStatusChange: (workspaceId: string, status: TerminalStatus) => void;
  onNativeTerminalId: (workspaceId: string, terminalId: string | null) => void;
  onInput: (workspaceId: string, terminalId: string, data: string, fromUser: boolean | undefined) => void;
  onTerminalPaste: (workspaceId: string, nativeId: string | null, data: TerminalPasteSource, confirmationEnabled: boolean) => Promise<boolean>;
  onTerminalReady: (workspaceId: string, terminal: Terminal, searchAddon: SearchAddon) => void;
  onTerminalDisposed: (workspaceId: string) => void;
  onSearchResults: (workspaceId: string, resultIndex: number, resultCount: number) => void;
  onTitleChange: (workspaceId: string, title: string) => void;
  onBell: (workspaceId: string) => void;
};

type WorkspaceTerminal = {
  id: string;
  instanceKey: number;
  label: string;
  remoteSessionId: string | null;
  remoteProtocol: "ssh" | "mosh" | "telnet" | "serial" | "ftp" | DesktopProtocol | null;
  localTarget: LocalTerminalTarget;
  remoteDesktopRequest?: RemoteDesktopConnectRequest | null;
  remoteHost: string | null;
  status: TerminalStatus;
  reopen?: ReopenSpec;
  hue?: string;
  savedId?: string;
  profileId?: string;
  // Set when the user renamed the tab, so shell titles stop overwriting it.
  pinnedLabel?: boolean;
  // Set for a browser tab: the page is shown inside the workspace instead of a terminal.
  webUrl?: string;
};

type ReopenSpec = { kind: "ftp"; request: FtpConnectRequest; label: string; savedId?: string } | { kind: "ssh"; request: SshConnectRequest; label: string; origin?: TerminalOrigin } | { kind: "local"; target: LocalTerminalTarget; label: string; savedId?: string };
type TerminalOrigin = { pinned?: boolean; hue?: string; savedId?: string };
// Persisted for "Restore tabs on next launch": saved-session ids and plain local shells only, never hosts or credentials.
type RestorableTab = { savedId: string; label: string } | { shell?: LocalShell; cwd?: string; label: string };
type GroupRunItem = { id: string; name: string; status: "queued" | "connecting" | "new server" | "connected" | "failed" | "cancelled"; error?: SshConnectFailure };
type GroupRun = { folder: string; items: GroupRunItem[]; running: boolean };
const GROUP_OPEN_CONCURRENCY = 4;

type SplitDirection = "none" | "right" | "down";

type LocalShell = "default" | "powershell" | "cmd" | "bash" | "zsh" | "fish";
type LocalShellChoice = Exclude<LocalShell, "default">;

type LocalTerminalTarget =
  | { type: "default"; shell?: LocalShell; cwd?: string; environment?: Array<[string, string]>; startupCommand?: string }
  | { type: "wsl"; distribution: string; username?: string; cwd?: string; environment?: Array<[string, string]>; startupCommand?: string };

function localShellLabel(target: LocalTerminalTarget | undefined): string | null {
  if (target?.type === "wsl") return "WSL";
  const shell = target?.shell;
  if (shell === "powershell") return "PowerShell";
  return shell && shell !== "default" ? shell : null;
}

let terminalInstanceCounter = 0;

function createWorkspaceTerminal(config: Partial<Omit<WorkspaceTerminal, "id" | "instanceKey" | "status">> = {}): WorkspaceTerminal {
  terminalInstanceCounter += 1;
  return {
    id: crypto.randomUUID(),
    instanceKey: terminalInstanceCounter,
    label: "local shell",
    remoteSessionId: null,
    remoteProtocol: null,
    localTarget: { type: "default" },
    remoteHost: null,
    status: "starting",
    ...config,
  };
}

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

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

type SessionListItem = {
  id?: string;
  name: string;
  detail: string;
  type: string;
  folder: string;
  active: boolean;
  favorite: boolean;
  tags: string[];
  lastUsedAt?: number | null;
};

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
  adjusted: string[];
};

type SessionListProblem = { message: string; canRestore: boolean };
type SessionListResponse = { sessions: SavedSession[]; problem: SessionListProblem | null };

type SessionNotice = string | { message: string; details: string[]; total: number };

type SnippetRecord = {
  id: string;
  title: string;
  description: string;
  command: string;
  tags: string[];
  variables: string[];
};

const MAX_SERVER_ALIVE_INTERVAL_SECONDS = 86_400;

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

type TelnetConnectRequest = {
  host: string;
  port: number;
  terminal: string;
  encoding: "utf-8" | "windows-1252";
  columns: number;
  rows: number;
};

type TelnetConnectResponse = {
  terminalId: string;
  host: string;
};

type SerialConnectRequest = {
  device: string;
  baudRate: number;
  dataBits: "five" | "six" | "seven" | "eight";
  stopBits: "one" | "two";
  parity: "none" | "odd" | "even";
  flowControl: "none" | "software" | "hardware";
  lineEnding: "none" | "cr-lf" | "cr" | "lf";
};

type SerialDeviceInfo = {
  device: string;
  kind: string;
};

type SerialConnectResponse = {
  terminalId: string;
  device: string;
};

type RemoteEntry = {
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

type RemoteTextDocument = {
  path: string;
  content: string;
  revision: string;
  size: number;
  modifiedUnixSeconds?: number | null;
  permissions?: number | null;
  encoding: "utf-8" | "windows-1252";
  backupCleanupFailed?: boolean;
};

type RemoteMonitorSnapshot = {
  hostname?: string | null;
  kernel?: string | null;
  uptimeSeconds?: number | null;
  loadAverage?: [number, number, number] | null;
  memoryTotalBytes?: number | null;
  memoryAvailableBytes?: number | null;
  rootDiskUsedPercent?: number | null;
  rootDiskTotalBytes?: number | null;
  rootDiskUsedBytes?: number | null;
  cpuUsedPercent?: number | null;
  networkRxBytesPerSecond?: number | null;
  networkTxBytesPerSecond?: number | null;
  currentUser?: string | null;
  sessionCount?: number | null;
  disks?: { mount: string; usedPercent: number; totalBytes: number; usedBytes: number }[];
  processCount?: number | null;
  supportedMetrics: string[];
};

type TransferProtocol = "sftp" | "scp" | "ftp";
type LocalUploadPickerKind = "files" | "directory";
type RemoteFileSort = "name" | "type" | "size" | "modified";

type TransferState = "queued" | "preparing" | "running" | "paused" | "cancelling" | "cancelled" | "completed" | "failed";

type SshTransferEvent = {
  transferId: string;
  terminalId: string;
  direction: "download" | "upload";
  protocol: TransferProtocol;
  source: string;
  destination: string;
  recursive: boolean;
  bytesTransferred: number;
  totalBytes?: number | null;
  bytesPerSecond?: number | null;
  etaSeconds?: number | null;
  state: TransferState;
  error?: string | null;
};

type AuditEventKind = "sessionOpened" | "connectionSucceeded" | "connectionFailed" | "disconnected" | "transferCompleted" | "transferFailed";
type AuditProtocol = "SSH" | "FTP" | "SFTP" | "SCP" | "RDP" | "VNC" | "TELNET" | "SERIAL" | "LOCAL";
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
type SshConnectFailure = { message: string; observedHostKey?: SshHostKeyInspection };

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
    previewSession(`preview-scale-${n}`, `host-${n}`, "SSH", `10.${(n >> 8) & 255}.${n & 255}.1`, "ops", `Fleet/Region ${n % 8}/Rack ${n % 40}`)),
];

function quickActions(keyboard: AppSettings["keyboard"]): Array<{ label: string; hint: string; icon: LucideIcon; shell?: LocalShellChoice }> {
  const isWindows = typeof navigator !== "undefined" && navigator.platform.includes("Win");
  const shellActions = isWindows
    ? [
      { label: "New PowerShell terminal", hint: "Windows", icon: TerminalIcon, shell: "powershell" as const },
      { label: "New cmd terminal", hint: "Windows", icon: TerminalIcon, shell: "cmd" as const },
    ]
    : [
      { label: "New bash terminal", hint: "Unix", icon: TerminalIcon, shell: "bash" as const },
      { label: "New zsh terminal", hint: "Unix", icon: TerminalIcon, shell: "zsh" as const },
      { label: "New fish terminal", hint: "Unix", icon: TerminalIcon, shell: "fish" as const },
    ];
  return [
    { label: "New local terminal", hint: formatShortcut(keyboard.newTerminal), icon: TerminalIcon },
    ...shellActions,
    ...(isWindows ? [{ label: "New WSL terminal", hint: "Windows", icon: TerminalIcon }] : []),
    { label: "Quick connect", hint: formatShortcut(keyboard.quickConnect), icon: Network },
    { label: "Open SFTP", hint: "", icon: Folder },
    { label: "Focus pane", hint: formatShortcut(keyboard.focusPane), icon: PanelRight },
    { label: "Settings", hint: "", icon: Settings2 },
    { label: "Credential vault", hint: "", icon: KeyRound },
    { label: "Snippets", hint: "", icon: BookOpen },
    { label: "Macros", hint: formatShortcut(keyboard.openMacros), icon: Play },
    { label: "Audit history", hint: "", icon: History },
    { label: "Command palette", hint: formatShortcut(keyboard.commandPalette), icon: Command },
  ];
}

const isLinuxApp = () => IS_TAURI && navigator.platform.includes("Linux");
// WebKit, on Linux and macOS, restricts writing to the clipboard as well.
const writesNativeClipboard = () => isLinuxApp() || (IS_TAURI && navigator.platform.startsWith("Mac"));

async function writeClipboardText(text: string): Promise<void> {
  if (writesNativeClipboard()) await invoke("clipboard_write_text", { text });
  else await navigator.clipboard.writeText(text);
}

async function readClipboardText(): Promise<string> {
  try {
    // A page that reads the clipboard has to wait for the user's permission.
    if (IS_TAURI) return await invoke<string>("clipboard_read_text");
    return await navigator.clipboard.readText();
  } catch {
    throw new Error("Clipboard text is unavailable. Use the keyboard paste shortcut.");
  }
}

/** RDP and VNC show a picture and FTP a list of files, so none of them takes terminal input. */
function hasTerminal(protocol: WorkspaceTerminal["remoteProtocol"]): boolean {
  return protocol !== "rdp" && protocol !== "vnc" && protocol !== "ftp";
}

function auditProtocol(protocol: string | null | undefined): AuditProtocol | null {
  const normalized = protocol?.toUpperCase();
  return normalized === "SSH" || normalized === "FTP" || normalized === "SFTP" || normalized === "SCP" || normalized === "RDP" || normalized === "VNC" || normalized === "TELNET" || normalized === "SERIAL" || normalized === "LOCAL"
    ? normalized
    : null;
}

function TerminalViewport({ detached, label, theme, workspaceId, instanceKey, remoteSessionId, remoteProtocol, localTarget, fontSize, fontFamily, scrollbackLines, cursorBlink, copyOnSelect, confirmMultilinePaste, rightClickPaste, highlight, onStatusChange, onNativeTerminalId, onInput, onTerminalPaste, onTerminalReady, onTerminalDisposed, onSearchResults, onTitleChange, onBell }: TerminalViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalIdRef = useRef<string | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const terminalOptionsRef = useRef({ fontSize, fontFamily, scrollbackLines, cursorBlink, theme });
  const fitTerminalRef = useRef<(() => void) | null>(null);
  const confirmMultilinePasteRef = useRef(confirmMultilinePaste);
  const rightClickPasteRef = useRef(rightClickPaste);
  const highlightRef = useRef(highlight);
  const highlighterRef = useRef<ReturnType<typeof attachTerminalHighlighter> | null>(null);
  useEffect(() => { highlightRef.current = highlight; highlighterRef.current?.configure(highlight); }, [highlight]);
  const sentSizeRef = useRef("");
  // While a tab is in its own window, only that window answers and sizes the shell.
  const detachedRef = useRef(detached);
  useEffect(() => {
    detachedRef.current = detached;
    if (detached) return;
    sentSizeRef.current = "";
    fitTerminalRef.current?.();
  }, [detached]);
  const copyOnSelectRef = useRef(copyOnSelect);
  useEffect(() => { copyOnSelectRef.current = copyOnSelect; }, [copyOnSelect]);

  useEffect(() => {
    const previous = terminalOptionsRef.current;
    terminalOptionsRef.current = { fontSize, fontFamily, scrollbackLines, cursorBlink, theme };
    const terminal = terminalRef.current;
    if (terminal) {
      terminal.options = { fontSize, fontFamily, cursorBlink, theme, scrollback: scrollbackLines };
      if (fontSize !== previous.fontSize || fontFamily !== previous.fontFamily) {
        const frame = window.requestAnimationFrame(() => fitTerminalRef.current?.());
        return () => window.cancelAnimationFrame(frame);
      }
    }
  }, [cursorBlink, fontFamily, fontSize, scrollbackLines, theme]);

  useEffect(() => {
    confirmMultilinePasteRef.current = confirmMultilinePaste;
    rightClickPasteRef.current = rightClickPaste;
  }, [confirmMultilinePaste, rightClickPaste]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let disposed = false;
    let unlistenOutput: UnlistenFn | undefined;
    let unlistenClosed: UnlistenFn | undefined;
    let unlistenState: UnlistenFn | undefined;
    let unlistenX11: UnlistenFn | undefined;
    let hasReportedRemoteError = false;
    let terminalClosed = false;
    const releaseListeners = () => {
      unlistenOutput?.();
      unlistenClosed?.();
      unlistenState?.();
      unlistenX11?.();
      unlistenOutput = undefined;
      unlistenClosed = undefined;
      unlistenState = undefined;
      unlistenX11 = undefined;
    };
    const terminal = new Terminal({
      allowProposedApi: true,
      convertEol: false,
      cursorBlink: terminalOptionsRef.current.cursorBlink,
      cursorStyle: "bar",
      fontFamily: terminalOptionsRef.current.fontFamily,
      fontSize: terminalOptionsRef.current.fontSize,
      lineHeight: 1.35,
      scrollback: terminalOptionsRef.current.scrollbackLines,
      theme: terminalOptionsRef.current.theme,
    });
    terminalRef.current = terminal;
    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    const searchAddon = new SearchAddon({ highlightLimit: 1000 });
    terminal.loadAddon(searchAddon);
    terminal.open(host);
    const title = terminal.onTitleChange((value) => onTitleChange(workspaceId, value));
    const bell = terminal.onBell(() => onBell(workspaceId));
    // Copies when the mouse is released, so neither a half-finished selection
    // nor a match highlighted by Find replaces the clipboard.
    const copySelection = () => window.setTimeout(() => {
      const selection = disposed ? "" : terminal.getSelection();
      if (copyOnSelectRef.current && selection) void writeClipboardText(selection).catch(() => undefined);
    }, 0);
    const onSelectionStart = (event: MouseEvent) => {
      if (event.button === 0 && copyOnSelectRef.current) window.addEventListener("mouseup", copySelection, { once: true });
    };
    host.addEventListener("mousedown", onSelectionStart, true);
    const searchResults = searchAddon.onDidChangeResults((event) => onSearchResults(workspaceId, event.resultIndex, event.resultCount));
    const terminalLinks = terminal.registerLinkProvider(createTerminalHttpLinkProvider(
      (bufferLineNumber) => terminal.buffer.active.getLine(bufferLineNumber),
      async (url) => {
        if (await confirmAction(`Open this external URL?\n\n${url}`) && !disposed) window.open(url, "_blank", "noopener,noreferrer");
      },
    ));
    onTerminalReady(workspaceId, terminal, searchAddon);

    sentSizeRef.current = "";
    const fit = () => {
      // A hidden tab has no size of its own; it is fitted when it is shown again.
      if (detachedRef.current || host.clientWidth === 0 || host.clientHeight === 0) return;
      fitAddon.fit();
      const terminalId = terminalIdRef.current;
      const size = `${terminalId}:${terminal.cols}x${terminal.rows}`;
      if (IS_TAURI && terminalId && remoteProtocol !== "serial" && size !== sentSizeRef.current) {
        sentSizeRef.current = size;
        const resizeCommand = remoteProtocol === "ssh" ? "ssh_resize" : remoteProtocol === "telnet" ? "telnet_resize" : "terminal_resize";
        void invoke(resizeCommand, {
          terminalId,
          cols: terminal.cols,
          rows: terminal.rows,
        }).catch(() => undefined);
      }
    };

    const resizeObserver = new ResizeObserver(fit);
    fitTerminalRef.current = fit;
    resizeObserver.observe(host);
    const initialFitFrame = window.requestAnimationFrame(fit);

    const input = listenTerminalInput(terminal, (data, fromUser) => {
      if (detachedRef.current) return;
      const terminalId = terminalIdRef.current;
      if (!IS_TAURI) {
        if (fromUser) terminal.write(data.replace(/\r/g, "\r\n"));
        return;
      }
      onInput(workspaceId, terminalId ?? "", data, fromUser);
    });

    const onPaste = (event: ClipboardEvent) => {
      const data = event.clipboardData?.getData("text/plain");
      if (data === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      const nativeId = terminalIdRef.current;
      void onTerminalPaste(workspaceId, nativeId, data, confirmMultilinePasteRef.current).then((handled) => {
        // Only the browser preview falls back to xterm paste. A native paste is
        // sent to the exact destinations pinned before asynchronous approval.
        if (!handled && !disposed && terminalIdRef.current === nativeId) terminal.paste(data);
      }).catch(() => {
        if (!disposed) terminal.writeln("\r\nPaste could not be completed. Check the terminal before retrying.");
      });
    };
    host.addEventListener("paste", onPaste, true);
    const onContextMenu = (event: MouseEvent) => {
      if (!IS_TAURI || !rightClickPasteRef.current || event.ctrlKey || event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        window.dispatchEvent(new CustomEvent("mobarust-terminal-menu", { detail: { id: workspaceId, x: event.clientX, y: event.clientY } }));
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void onTerminalPaste(workspaceId, terminalIdRef.current, readClipboardText, confirmMultilinePasteRef.current);
    };
    host.addEventListener("contextmenu", onContextMenu, true);
    const highlighter = attachTerminalHighlighter(terminal, highlightRef.current);
    highlighterRef.current = highlighter;

    const boot = async () => {
      onStatusChange(workspaceId, "starting");
      if (!IS_TAURI) {
        terminal.writeln("MobaRust browser preview");
        terminal.writeln("The real PTY is enabled in the desktop runtime.");
        terminal.writeln("\x1b[38;5;179m$\x1b[0m preview --ready");
        onStatusChange(workspaceId, "connected");
        return;
      }

      try {
        const reportStateError = (state: "reconnecting" | "failed", reason: string | null | undefined) => {
          const error = remoteSessionStateError(remoteProtocol, state, reason);
          if (!error) return;
          terminal.writeln(`\r\n\x1b[38;5;203m${error}\x1b[0m`);
          hasReportedRemoteError = true;
        };
        const updateRemoteState = (terminalId: string, state: SshSessionEvent["state"], error?: string | null) => {
          if (terminalId !== terminalIdRef.current) return;
          if (state === "connected") {
            hasReportedRemoteError = false;
            onStatusChange(workspaceId, "connected");
            fit();
          } else if (state === "reconnecting") {
            reportStateError("reconnecting", error);
            if (!error) hasReportedRemoteError = false;
            sentSizeRef.current = "";
            onStatusChange(workspaceId, "reconnecting");
          } else if (state === "failed") {
            reportStateError("failed", error);
            onStatusChange(workspaceId, "error");
          } else if (state === "disconnected") onStatusChange(workspaceId, remoteSessionCloseStatus(remoteProtocol, error));
        };
        const outputEvent = remoteProtocol === "ssh" ? "ssh://output" : remoteProtocol === "telnet" ? "telnet://output" : remoteProtocol === "serial" ? "serial://output" : "terminal://output";
        const closedEvent = remoteProtocol === "ssh" ? "ssh://closed" : remoteProtocol === "telnet" ? "telnet://closed" : remoteProtocol === "serial" ? "serial://closed" : "terminal://closed";
        unlistenOutput = await listen<TerminalOutputEvent>(outputEvent, (event) => {
          if (event.payload.terminalId === terminalIdRef.current) terminal.write(event.payload.data);
        });
        unlistenClosed = await listen<TerminalClosedEvent>(closedEvent, (event) => {
          if (event.payload.terminalId !== terminalIdRef.current) return;
          terminalClosed = true;
          const error = remoteSessionCloseError(remoteProtocol, event.payload.reason);
          if (error && !hasReportedRemoteError) terminal.writeln(`\r\n\x1b[38;5;203m${error}\x1b[0m`);
          onStatusChange(workspaceId, remoteSessionCloseStatus(remoteProtocol, event.payload.reason));
        });
        if (remoteProtocol === "ssh") {
          unlistenState = await listen<SshSessionEvent>("ssh://state", (event) => {
            updateRemoteState(event.payload.terminalId, event.payload.state, event.payload.error);
          });
          unlistenX11 = await listen<SshX11Event>("ssh://x11", (event) => {
            if (event.payload.terminalId !== terminalIdRef.current) return;
            if (event.payload.state === "failed") {
              const error = sanitizeTerminalErrorDetail(event.payload.error) ?? "The X11 display is unavailable. Check your local X server.";
              terminal.writeln(`\r\n\x1b[38;5;203m${error}\x1b[0m`);
            }
          });
        }
        if (remoteProtocol === "telnet") {
          unlistenState = await listen<TelnetSessionEvent>("telnet://state", (event) => {
            updateRemoteState(event.payload.terminalId, event.payload.state, event.payload.error);
          });
        }
        if (remoteProtocol === "serial") {
          unlistenState = await listen<SerialSessionEvent>("serial://state", (event) => {
            updateRemoteState(event.payload.terminalId, event.payload.state, event.payload.error);
          });
        }
        if (disposed) {
          releaseListeners();
          return;
        }
        if (remoteSessionId) {
          terminalIdRef.current = remoteSessionId;
          onNativeTerminalId(workspaceId, remoteSessionId);
          const attachCommand = remoteProtocol === "ssh" ? "ssh_attach" : remoteProtocol === "telnet" ? "telnet_attach" : remoteProtocol === "serial" ? "serial_attach" : "terminal_attach";
          const closeCommand = remoteProtocol === "ssh" ? "ssh_close" : remoteProtocol === "telnet" ? "telnet_close" : remoteProtocol === "serial" ? "serial_close" : "terminal_close";
          await invoke(attachCommand, { terminalId: remoteSessionId });
          if (disposed) {
            void invoke(closeCommand, { terminalId: remoteSessionId }).catch(() => undefined);
            return;
          }
          // A close event may arrive before attachment's IPC reply.
          if (terminalClosed) return;
          onStatusChange(workspaceId, "connected");
          fit();
          return;
        }
        const terminalId = await invoke<string>("terminal_spawn", {
          cols: terminal.cols,
          rows: terminal.rows,
          target: localTarget,
        });
        if (disposed) {
          void invoke("terminal_close", { terminalId }).catch(() => undefined);
          return;
        }
        terminalIdRef.current = terminalId;
        onNativeTerminalId(workspaceId, terminalId);
        fit();
        await invoke("terminal_attach", { terminalId });
        if (!disposed && !terminalClosed) onStatusChange(workspaceId, "connected");
      } catch {
        if (disposed) {
          releaseListeners();
          return;
        }
        if (!remoteProtocol && terminalIdRef.current) {
          const terminalId = terminalIdRef.current;
          terminalIdRef.current = null;
          onNativeTerminalId(workspaceId, null);
          void invoke("terminal_close", { terminalId }).catch(() => undefined);
        }
        onStatusChange(workspaceId, "error");
        const message = remoteProtocol
          ? `Unable to initialize the ${remoteProtocol.toUpperCase()} terminal session.`
          : "Unable to start the local PTY. Close this pane and retry; check the saved shell and startup settings.";
        terminal.writeln(`\r\n\x1b[38;5;203m${message}\x1b[0m`);
      }
    };
    void boot();

    return () => {
      disposed = true;
      input.dispose();
      title.dispose();
      bell.dispose();
      host.removeEventListener("mousedown", onSelectionStart, true);
      searchResults.dispose();
      terminalLinks.dispose();
      host.removeEventListener("paste", onPaste, true);
      host.removeEventListener("contextmenu", onContextMenu, true);
      highlighter.dispose();
      highlighterRef.current = null;
      resizeObserver.disconnect();
      fitTerminalRef.current = null;
      window.cancelAnimationFrame(initialFitFrame);
      releaseListeners();
      const terminalId = terminalIdRef.current;
      onNativeTerminalId(workspaceId, null);
      if (IS_TAURI && terminalId) {
        const closeCommand = remoteProtocol === "ssh" ? "ssh_close" : remoteProtocol === "telnet" ? "telnet_close" : remoteProtocol === "serial" ? "serial_close" : "terminal_close";
        void invoke(closeCommand, { terminalId }).catch(() => undefined);
      }
      terminalIdRef.current = null;
      terminalRef.current = null;
      onTerminalDisposed(workspaceId);
      terminal.dispose();
    };
  }, [instanceKey, localTarget, onBell, onTerminalPaste, onInput, onNativeTerminalId, onSearchResults, onStatusChange, onTerminalDisposed, onTerminalReady, onTitleChange, remoteProtocol, remoteSessionId, workspaceId]);

  useEffect(() => {
    // Renaming a pane updates its input name without restarting its session.
    terminalRef.current?.textarea?.setAttribute("aria-label", `${label} terminal input`);
  }, [label, instanceKey, localTarget, remoteProtocol, remoteSessionId]);

  return <div className="terminal-host" ref={hostRef} role="group" aria-label={`${label} · ${remoteProtocol ? remoteProtocol.toUpperCase() : "local"} terminal`} />;
}

/** Builds a CSS cursor from the server's image, sized for the local display. */
function remoteCursorStyle(shape: RemoteCursor): string {
  if (shape.kind === "hidden") return "none";
  if (shape.kind === "default") return "default";
  const canvas = document.createElement("canvas");
  canvas.width = shape.width;
  canvas.height = shape.height;
  canvas.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(shape.rgba), shape.width, shape.height), 0, 0);
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  const url = `url("${canvas.toDataURL()}")`;
  const scaled = `image-set(${url} ${ratio}x) ${Math.floor(shape.hotspotX / ratio)} ${Math.floor(shape.hotspotY / ratio)}, default`;
  // WebKit has no scaled cursors, so there the image keeps its own size.
  return CSS.supports("cursor", scaled) ? scaled : `${url} ${shape.hotspotX} ${shape.hotspotY}, default`;
}

function RemoteDesktopViewport({ workspaceId, instanceKey, request, onStatusChange, onNativeTerminalId }: {
  workspaceId: string;
  instanceKey: number;
  request: RemoteDesktopConnectRequest;
  onStatusChange: (workspaceId: string, status: TerminalStatus) => void;
  onNativeTerminalId: (workspaceId: string, terminalId: string | null) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionIdRef = useRef<string | null>(null);
  const capabilitiesRef = useRef<RemoteDesktopCapabilities | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState({ width: request.width, height: request.height });
  const [remoteClipboard, setRemoteClipboard] = useState<string | null>(null);
  const [clipboardCopied, setClipboardCopied] = useState(false);
  const [connectAttempt, setConnectAttempt] = useState(0);
  const hostKey = `${request.host}:${request.port}`;
  const [clipboardOn, setClipboardOn] = useState(() => request.protocol === "rdp" ? parseHostMap(readUiPref("rdpClipboard"), isSwitch)[hostKey] ?? true : request.clipboardEnabled);
  const [cursor, setCursor] = useState("default");
  const [connected, setConnected] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  // The last text either side copied, so the same text is never sent back.
  const sharedClipboardRef = useRef<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState<string | null>(null);
  const lastRemotePointerRef = useRef<RemoteDesktopPoint | null>(null);
  const pressedRemoteKeysRef = useRef<Set<number>>(new Set());
  const pointerQueueRef = useRef<RemoteDesktopPointerQueueItem[]>([]);
  const pointerFlushActiveRef = useRef(false);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    let disposed = false;
    let failed = false;
    let resizeTimer: number | null = null;
    let pendingResize: RemoteDesktopSize | null = null;
    let lastSentResize: RemoteDesktopSize | null = null;
    let sizeCorrected = false;
    let stretchTimer: number | undefined;

    const setErrorAndFail = (message: string) => {
      if (disposed) return;
      failed = true;
      frames.reset();
      const sessionId = sessionIdRef.current;
      if (sessionId) void invoke("remote_desktop_stop", { sessionId }).catch(() => undefined);
      setError(message);
      onStatusChange(workspaceId, "error");
    };

    // Real pixels, so remote text is as sharp as local text on a scaled display.
    const pixelRatio = () => request.protocol === "rdp" ? Math.max(1, window.devicePixelRatio || 1) : 1;
    const paneSize = () => boundedRemoteDesktopSize(host.clientWidth * pixelRatio(), host.clientHeight * pixelRatio());
    const sendResize = () => {
      if (!remoteDesktopCanResize(request.protocol, capabilitiesRef.current)) return;
      const size = paneSize();
      if (!size) return;
      // Until the server has redrawn itself, stretch the old picture over the
      // new area instead of showing black bands beside it.
      if (remoteDesktopSizeChanged({ width: canvas.width, height: canvas.height }, size)) {
        canvas.style.objectFit = "fill";
        window.clearTimeout(stretchTimer);
        stretchTimer = window.setTimeout(() => { canvas.style.objectFit = ""; }, 2500);
      }
      pendingResize = size;
      if (resizeTimer !== null) return;
      resizeTimer = window.setTimeout(() => {
        resizeTimer = null;
        const next = pendingResize;
        pendingResize = null;
        const sessionId = sessionIdRef.current;
        if (disposed || !next || !IS_TAURI || !sessionId || !remoteDesktopSizeChanged(lastSentResize, next)) return;
        lastSentResize = next;
        void invoke("remote_desktop_resize", { sessionId, ...next }).catch(() => undefined);
      }, 150);
    };

    const frames = new RemoteFramebufferQueue(
      async (generation) => {
        const sessionId = sessionIdRef.current;
        // A hidden tab leaves its picture waiting; the helper then stays quiet
        // until the tab is shown and the newest picture is fetched.
        if (disposed || !sessionId || host.clientWidth === 0) return new ArrayBuffer(0);
        return invoke<ArrayBuffer>("remote_desktop_framebuffer", { sessionId, generation });
      },
      ({ width, height, pixels }) => {
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          canvas.style.objectFit = "";
          setDimensions({ width, height });
          // Some servers open with their own size; ask once more for the pane's.
          if (!sizeCorrected && lastSentResize && Math.abs(lastSentResize.width - width) > 8) {
            sizeCorrected = true;
            lastSentResize = null;
            sendResize();
          }
        }
        const context = canvas.getContext("2d");
        if (!context) throw new Error("The remote desktop renderer is unavailable.");
        context.putImageData(new ImageData(pixels, width, height), 0, 0);
      },
      (error) => setErrorAndFail(String(error)),
    );

    const boot = async () => {
      setError(null);
      capabilitiesRef.current = null;
      setRemoteClipboard(null);
      setClipboardCopied(false);
      setFullscreenError(null);
      lastRemotePointerRef.current = null;
      pressedRemoteKeysRef.current.clear();
      pointerQueueRef.current = [];
      onStatusChange(workspaceId, "starting");
      if (!IS_TAURI) {
        setError(`${request.protocol.toUpperCase()} requires the desktop runtime; browser preview does not open remote hosts.`);
        onStatusChange(workspaceId, "error");
        return;
      }
      try {
        const onEvent = new Channel<RemoteDesktopEvent>((helperEvent) => {
          if (disposed) return;
          if (helperEvent.event === "capabilities") {
            if (helperEvent.payload.capabilities.protocol !== request.protocol) {
              setErrorAndFail("The remote desktop helper reported the wrong protocol.");
              return;
            }
            capabilitiesRef.current = helperEvent.payload.capabilities;
            if (helperEvent.payload.capabilities.serverResize) sendResize();
          }
          if (helperEvent.event === "state") {
            const active = helperEvent.payload.state === "active";
            setConnected(active);
            if (!active) {
              // A new connection knows neither the copied text nor the cursor.
              sharedClipboardRef.current = null;
              setCursor("default");
            }
            if (active && !document.querySelector("dialog[open]")) canvas.focus();
            if (helperEvent.payload.state === "ready" || helperEvent.payload.state === "active") {
              setError(null);
              onStatusChange(workspaceId, "connected");
            }
            if (helperEvent.payload.state === "reconnecting") {
              frames.reset();
              canvas.width = request.width;
              canvas.height = request.height;
              canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
              setDimensions({ width: request.width, height: request.height });
              capabilitiesRef.current = null;
              setRemoteClipboard(null);
              setClipboardCopied(false);
              lastRemotePointerRef.current = null;
              pressedRemoteKeysRef.current.clear();
              pointerQueueRef.current = [];
              onStatusChange(workspaceId, "reconnecting");
            }
            if (helperEvent.payload.state === "failed" || helperEvent.payload.state === "crashed") {
              failed = true;
              frames.reset();
              setError((current) => preserveRemoteDesktopError(current, REMOTE_DESKTOP_FALLBACK_ERROR));
              onStatusChange(workspaceId, "error");
            }
            if (helperEvent.payload.state === "stopped") { failed = true; frames.reset(); onStatusChange(workspaceId, "closed"); }
          }
          if (helperEvent.event === "framebuffer") frames.request(helperEvent.payload.generation);
          if (helperEvent.event === "clipboard") {
            if (!remoteDesktopCanReceiveClipboard(request.protocol, clipboardOn, capabilitiesRef.current)) {
              setErrorAndFail("The remote desktop helper sent clipboard data without negotiated opt-in.");
              return;
            }
            const { text } = helperEvent.payload;
            sharedClipboardRef.current = text;
            if (request.protocol === "rdp") {
              // The banner is the fallback when the window may not write right now.
              writeClipboardText(text).then(() => setRemoteClipboard(null), () => { setRemoteClipboard(text); setClipboardCopied(false); });
            } else {
              setRemoteClipboard(text);
              setClipboardCopied(false);
            }
          }
          if (helperEvent.event === "cursor") setCursor(remoteCursorStyle(helperEvent.payload.shape));
          if (helperEvent.event === "diagnostic") setError(helperEvent.payload.message);
        });
        const size = request.protocol === "rdp" ? paneSize() : null;
        const launch: RemoteDesktopConnectRequest = {
          ...request,
          ...size,
          clipboardEnabled: clipboardOn,
          desktopScale: request.protocol === "rdp" ? remoteDesktopScale(window.devicePixelRatio) : 100,
          trustedCertificate: request.protocol === "rdp" ? parseHostMap(readUiPref("rdpTrustedCertificates"), isFingerprint)[hostKey] : undefined,
        };
        if (size) lastSentResize = size;
        const response = await invoke<RemoteDesktopConnectResponse>("remote_desktop_start", { request: launch, onEvent });
        if (disposed || failed) {
          void invoke("remote_desktop_stop", { sessionId: response.sessionId }).catch(() => undefined);
          return;
        }
        sessionIdRef.current = response.sessionId;
        onNativeTerminalId(workspaceId, response.sessionId);
        frames.refresh();
        sendResize();
      } catch (startError) {
        setErrorAndFail(String(startError));
      }
    };

    const syncFullscreen = () => setIsFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener("fullscreenchange", syncFullscreen);

    let shown = host.clientWidth > 0;
    const observer = new ResizeObserver(() => {
      if (!shown && host.clientWidth > 0) frames.refresh();
      shown = host.clientWidth > 0;
      sendResize();
    });
    observer.observe(host);
    void boot();

    return () => {
      disposed = true;
      frames.dispose();
      lastRemotePointerRef.current = null;
      pressedRemoteKeysRef.current.clear();
      pointerQueueRef.current = [];
      observer.disconnect();
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      window.clearTimeout(stretchTimer);
      resizeTimer = null;
      pendingResize = null;
      document.removeEventListener("fullscreenchange", syncFullscreen);
      const sessionId = sessionIdRef.current;
      sessionIdRef.current = null;
      onNativeTerminalId(workspaceId, null);
      if (IS_TAURI && sessionId) void invoke("remote_desktop_stop", { sessionId }).catch(() => undefined);
    };
  }, [clipboardOn, connectAttempt, hostKey, instanceKey, onNativeTerminalId, onStatusChange, request, workspaceId]);

  const copyRemoteClipboard = async () => {
    if (remoteClipboard === null) return;
    if (!navigator.clipboard?.writeText) {
      setError("The desktop runtime does not expose a safe clipboard writer.");
      return;
    }
    try {
      await navigator.clipboard.writeText(remoteClipboard);
      setClipboardCopied(true);
    } catch {
      setError("Copying remote clipboard text was blocked by the desktop runtime.");
    }
  };

  const dismissRemoteClipboard = () => {
    setRemoteClipboard(null);
    setClipboardCopied(false);
  };

  const toggleFullscreen = async () => {
    const host = frameRef.current;
    if (!host) return;
    setFullscreenError(null);
    try {
      if (document.fullscreenElement === host) await document.exitFullscreen();
      else {
        await host.requestFullscreen();
        // Lets Alt+Tab, Escape and the Windows key reach the remote computer.
        await (navigator as Navigator & { keyboard?: { lock?: () => Promise<void> } }).keyboard?.lock?.().catch(() => undefined);
        canvasRef.current?.focus();
      }
    } catch {
      setFullscreenError("Fullscreen mode was blocked by the desktop runtime.");
    }
  };

  const sendKey = (event: ReactKeyboardEvent<HTMLCanvasElement>, pressed: boolean) => {
    const sessionId = sessionIdRef.current;
    const code = remoteDesktopKeyCode(request.protocol, event.code, event.key);
    if (!IS_TAURI || !sessionId || code === null) return;
    event.preventDefault();
    pressedRemoteKeysRef.current = new Set(remoteDesktopKeyState([...pressedRemoteKeysRef.current], code, pressed));
    void invoke("remote_desktop_key", { sessionId, scancode: code, pressed }).catch((sendError) => setError(String(sendError)));
  };

  const flushPointerQueue = useCallback(async () => {
    if (pointerFlushActiveRef.current) return;
    pointerFlushActiveRef.current = true;
    try {
      while (pointerQueueRef.current.length > 0) {
        const item = pointerQueueRef.current.shift();
        if (!item || item.command.sessionId !== sessionIdRef.current) continue;
        try {
          await invoke("remote_desktop_pointer", item.command);
        } catch (sendError) {
          pointerQueueRef.current = [];
          setError(String(sendError));
          break;
        }
      }
    } finally {
      pointerFlushActiveRef.current = false;
    }
  }, []);

  const queuePointer = useCallback((command: { sessionId: string; x: number; y: number; buttons: number }, coalescible: boolean) => {
    pointerQueueRef.current = enqueueRemoteDesktopPointer(pointerQueueRef.current, { command, coalescible });
    if (!pointerFlushActiveRef.current) void flushPointerQueue();
  }, [flushPointerQueue]);

  const sendPointer = (event: ReactPointerEvent<HTMLCanvasElement>, coalescible = false) => {
    const sessionId = sessionIdRef.current;
    const canvas = canvasRef.current;
    if (!IS_TAURI || !sessionId || !canvas) return;
    const mapped = mapRemoteDesktopPoint(event.clientX, event.clientY, canvas.getBoundingClientRect(), canvas.width, canvas.height);
    const point = remoteDesktopPointerPoint(mapped, lastRemotePointerRef.current, event.buttons);
    if (!point) return;
    if (mapped) lastRemotePointerRef.current = mapped;
    const { x, y } = point;
    queuePointer({ sessionId, x, y, buttons: event.buttons }, coalescible);
    if (event.buttons === 0) lastRemotePointerRef.current = null;
  };

  const capturePointer = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    sendPointer(event);
  };

  const releasePointer = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    sendPointer(event);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const releaseRemoteInput = useCallback(() => {
    const sessionId = sessionIdRef.current;
    const lastPointer = lastRemotePointerRef.current;
    if (IS_TAURI && sessionId && lastPointer) {
      queuePointer({ sessionId, ...lastPointer, buttons: 0 }, false);
    }
    if (IS_TAURI && sessionId) {
      for (const scancode of pressedRemoteKeysRef.current) {
        void invoke("remote_desktop_key", { sessionId, scancode, pressed: false }).catch((sendError) => setError(String(sendError)));
      }
    }
    lastRemotePointerRef.current = null;
    pressedRemoteKeysRef.current.clear();
  }, [queuePointer]);

  useEffect(() => {
    window.addEventListener("blur", releaseRemoteInput);
    return () => window.removeEventListener("blur", releaseRemoteInput);
  }, [releaseRemoteInput]);

  const sendWheel = (event: ReactWheelEvent<HTMLCanvasElement>) => {
    const sessionId = sessionIdRef.current;
    const canvas = canvasRef.current;
    if (!IS_TAURI || !sessionId || !canvas || !Number.isFinite(event.deltaY) || event.deltaY === 0) return;
    const point = mapRemoteDesktopPoint(event.clientX, event.clientY, canvas.getBoundingClientRect(), canvas.width, canvas.height);
    if (!point) return;
    const { x, y } = point;
    event.preventDefault();
    void invoke("remote_desktop_wheel", { sessionId, x, y, delta: event.deltaY > 0 ? 120 : -120 }).catch((sendError) => setError(String(sendError)));
  };

  const paste = (event: ReactClipboardEvent<HTMLCanvasElement>) => {
    const sessionId = sessionIdRef.current;
    const text = event.clipboardData.getData("text/plain");
    if (!IS_TAURI || !sessionId || !text) return;
    if (!remoteDesktopCanSendClipboard(request.protocol, clipboardOn, capabilitiesRef.current)) {
      event.preventDefault();
      setError(!clipboardOn
        ? `${request.protocol.toUpperCase()} clipboard redirection is disabled for this session.`
        : "The native helper does not advertise clipboard input for this session.");
      return;
    }
    event.preventDefault();
    void invoke("remote_desktop_clipboard", { payload: { sessionId, text } }).catch((sendError) => setError(String(sendError)));
  };

  const reconnect = () => setConnectAttempt((attempt) => attempt + 1);

  const rejected = rejectedCertificate(error);
  const trustCertificateAndReconnect = async (fingerprint: string) => {
    const known = parseHostMap(readUiPref("rdpTrustedCertificates"), isFingerprint);
    const changed = Boolean(known[hostKey]);
    const approved = await confirmAction(
      changed
        ? `The certificate of ${request.host} has changed since you approved it. That happens when Windows renews it or the computer was reinstalled, but it can also mean that another computer is answering. Approve only if you expected this.\n\nNew fingerprint: ${shortFingerprint(fingerprint)}`
        : `${request.host} presented a certificate that no trusted authority signed. This is normal for Windows computers with default settings. MobaRust will remember this certificate and warn you if it changes.\n\nFingerprint: ${shortFingerprint(fingerprint)}`,
      changed ? "RDP certificate changed" : "Untrusted RDP certificate",
      "Trust and connect",
      !changed,
    );
    if (!approved) return;
    writeUiPref("rdpTrustedCertificates", JSON.stringify(withHost(known, hostKey, fingerprint)));
    reconnect();
  };

  // Offers newly copied local text to the server, as Windows Remote Desktop does.
  const shareLocalClipboard = useCallback(async () => {
    const sessionId = sessionIdRef.current;
    if (!IS_TAURI || request.protocol !== "rdp" || !sessionId || !clipboardOn || document.activeElement !== canvasRef.current) return;
    const text = await readClipboardText().catch(() => "");
    if (!text || text === sharedClipboardRef.current || sessionId !== sessionIdRef.current) return;
    sharedClipboardRef.current = text;
    await invoke("remote_desktop_clipboard", { payload: { sessionId, text } }).catch(() => undefined);
  }, [clipboardOn, request.protocol]);
  useEffect(() => {
    const share = () => void shareLocalClipboard();
    window.addEventListener("focus", share);
    if (connected) share();
    return () => window.removeEventListener("focus", share);
  }, [connected, shareLocalClipboard]);

  const toggleClipboard = () => {
    writeUiPref("rdpClipboard", JSON.stringify(withHost(parseHostMap(readUiPref("rdpClipboard"), isSwitch), hostKey, !clipboardOn)));
    sharedClipboardRef.current = null;
    setClipboardOn(!clipboardOn);
  };

  const sendCtrlAltDel = async () => {
    const sessionId = sessionIdRef.current;
    if (!IS_TAURI || !sessionId) return;
    const codes = CTRL_ALT_DEL.flatMap((code) => remoteDesktopKeyCode(request.protocol, code, code) ?? []);
    try {
      for (const scancode of codes) await invoke("remote_desktop_key", { sessionId, scancode, pressed: true });
      for (const scancode of [...codes].reverse()) await invoke("remote_desktop_key", { sessionId, scancode, pressed: false });
    } catch (sendError) {
      setError(String(sendError));
    }
    canvasRef.current?.focus();
  };

  return <div className="remote-desktop-frame" ref={frameRef}>
    <div className="remote-desktop-bar" role="toolbar" aria-label="Remote desktop">
      <strong>{request.host}</strong><span>{connected ? `${dimensions.width} × ${dimensions.height}` : error ? "disconnected" : "connecting…"}</span>
      <div>
        <button type="button" disabled={!connected} title="Send Ctrl+Alt+Del to the remote computer" onClick={() => void sendCtrlAltDel()}><KeyRound size={13} /> Ctrl+Alt+Del</button>
        {request.protocol === "rdp" && <button type="button" aria-pressed={clipboardOn} title={clipboardOn ? "Text copied on either computer can be pasted on the other. Click to turn off; the session reconnects." : "Share copied text with this computer. The session reconnects."} onClick={toggleClipboard}><Copy size={13} /> Clipboard {clipboardOn ? "on" : "off"}</button>}
        <button type="button" title="Reconnect" onClick={reconnect}><RefreshCw size={13} /> Reconnect</button>
        <button type="button" title={isFullscreen ? "Exit full screen" : "Full screen"} onClick={() => void toggleFullscreen()}>{isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />} {isFullscreen ? "Exit full screen" : "Full screen"}</button>
      </div>
    </div>
    <div className="remote-desktop-viewport" ref={hostRef} aria-label={`${request.protocol.toUpperCase()} remote desktop`}>
    <canvas ref={canvasRef} className="remote-desktop-canvas" tabIndex={0} onKeyDown={(event) => sendKey(event, true)} onKeyUp={(event) => sendKey(event, false)} onPointerDown={capturePointer} onPointerUp={releasePointer} onPointerCancel={releasePointer} onFocus={() => void shareLocalClipboard()} style={{ cursor }} onPointerMove={(event) => sendPointer(event, true)} onWheel={sendWheel} onPaste={paste} onContextMenu={(event) => event.preventDefault()} />
    {remoteClipboard !== null && <div className="remote-desktop-clipboard" role="status" aria-live="polite"><div><strong>Remote clipboard received</strong><small>Review it before copying to this computer.</small></div><button type="button" className="outline-button" onClick={() => void copyRemoteClipboard()}><Copy size={13} />{clipboardCopied ? "Copied" : "Copy text"}</button><button type="button" className="outline-button" onClick={dismissRemoteClipboard}>Dismiss</button></div>}
    {error && <div className="remote-desktop-reconnect" role="alert"><div><strong>Remote desktop unavailable</strong><small>{rejected ? "The server certificate is not trusted yet." : error}</small></div>{rejected && <button type="button" className="outline-button" onClick={() => void trustCertificateAndReconnect(rejected)}><ShieldCheck size={13} />Trust certificate and connect</button>}<button type="button" className="outline-button" onClick={reconnect}><RefreshCw size={13} />Reconnect</button></div>}
    {fullscreenError && <div className="remote-desktop-notice" role="status" aria-live="polite">{fullscreenError}</div>}
    </div>
  </div>;
}

function TerminalLayoutView({
  node,
  terminals,
  background,
  broadcastTargets,
  broadcastPaused,
  configuringBroadcast,
  renderPane,
  onFocus,
  onPaneClick,
  onPaneMenu,
  onStartResize,
  onAdjustResize,
  onResetResize,
}: {
  node: TerminalLayoutNode;
  terminals: WorkspaceTerminal[];
  background?: string;
  broadcastTargets: readonly string[] | null;
  broadcastPaused: boolean;
  configuringBroadcast: boolean;
  renderPane: (terminal: WorkspaceTerminal) => ReactNode;
  onFocus: (terminalId: string) => void;
  onPaneClick: (terminalId: string) => void;
  onPaneMenu: (terminalId: string, x: number, y: number) => void;
  onStartResize: (event: ReactMouseEvent<HTMLDivElement>, path: SplitPath, direction: Exclude<SplitDirection, "none">) => void;
  onAdjustResize: (event: ReactKeyboardEvent<HTMLDivElement>, path: SplitPath, direction: Exclude<SplitDirection, "none">) => void;
  onResetResize: (path: SplitPath) => void;
}) {
  const targetLabels = broadcastTargets ? broadcastTargetLabels(terminals) : null;
  const visibleBounds = broadcastTargets ? null : paneBounds(node);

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
        aria-label="Resize split panes"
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

  return <div className={`terminal-layout-root${broadcastTargets ? " broadcast-grid" : ""}`} style={broadcastTargets ? { "--broadcast-columns": broadcastTargets.length <= 3 ? broadcastTargets.length : Math.ceil(Math.sqrt(broadcastTargets.length)) } as CSSProperties : undefined} inert={configuringBroadcast} aria-label={broadcastTargets ? "Broadcast terminals" : undefined} role={broadcastTargets ? "group" : undefined}>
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
      const backgroundColor = terminal.remoteProtocol === "rdp" || terminal.remoteProtocol === "vnc" ? undefined : background;
      return <div key={`pane-${terminal.id}`} className={`terminal-pane terminal-layout-pane ${visible ? "active" : "terminal-pane-hidden"}${receiving ? " broadcast-pane" : ""}`} style={visible ? { ...style, backgroundColor } : undefined} aria-hidden={!visible} onMouseDown={() => onFocus(terminal.id)} onFocusCapture={() => onFocus(terminal.id)} onClick={() => onPaneClick(terminal.id)} onContextMenu={(event) => { if (hasTerminal(terminal.remoteProtocol)) { event.preventDefault(); onPaneMenu(terminal.id, event.clientX, event.clientY); } }}>
        {renderPane(terminal)}
        {receiving && <div className="broadcast-pane-heading">
          <div className="broadcast-pane-identity"><strong title={targetLabels?.get(terminal.id)}>{targetLabels?.get(terminal.id)}</strong><span title={terminal.remoteHost ?? "Local shell"}>{terminal.remoteHost ?? "Local shell"}</span></div>
          <span className="broadcast-pane-receiving"><Radio size={13} aria-hidden="true" /> {broadcastPaused ? "Input paused" : "Receives input"}</span>
        </div>}
      </div>;
    })}
    {!broadcastTargets && node.kind === "split" && <div className="terminal-layout-guides">{renderGuides(node, [])}</div>}
  </div>;
}

function App() {
  const [activeView, setActiveView] = useState<View>("terminal");
  const [terminalTabs, setTerminalTabs] = useState<WorkspaceTerminal[]>(() => [createWorkspaceTerminal()]);
  const [activeTerminalId, setActiveTerminalId] = useState("");
  const [terminalLayout, setTerminalLayout] = useState<TerminalLayoutNode>({ kind: "pane", terminalId: "" });
  const [terminalSearchOpen, setTerminalSearchOpen] = useState(false);
  const [terminalSearchQuery, setTerminalSearchQuery] = useState("");
  const [terminalSearchCaseSensitive, setTerminalSearchCaseSensitive] = useState(false);
  const [terminalSearchResult, setTerminalSearchResult] = useState({ resultIndex: -1, resultCount: 0 });
  const [search, setSearch] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [quickConnectOpen, setQuickConnectOpen] = useState(false);
  const [quickConnectHost, setQuickConnectHost] = useState("");
  const [toolsTab, setToolsTab] = useState<ToolTab | null>(null);
  const [pinnedTools, setPinnedTools] = useState<readonly ToolId[]>(() => parsePinnedTools(readUiPref("pinnedTools")));
  const togglePinnedToolId = useCallback((id: ToolId) => {
    setPinnedTools((current) => {
      const next = togglePinnedTool(current, id);
      writeUiPref("pinnedTools", JSON.stringify(next));
      return next;
    });
  }, []);
  const [wslTerminalOpen, setWslTerminalOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const openSettings = () => { setSettingsError(null); setSettingsOpen(true); };
  const [credentialsOpen, setCredentialsOpen] = useState(false);
  const [snippetsOpen, setSnippetsOpen] = useState(false);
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
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  const colorTheme: ColorTheme = settings.general.theme === "system" ? (systemDark ? "dark" : "light") : settings.general.theme;
  const [terminalAppearance, setTerminalAppearance] = useState<TerminalPreferences>(() => ({
    ...terminalAppearanceFromPrefs(readUiPref("terminalFont"), readUiPref("terminalPalette")),
    rightClickPaste: readUiPref("rightClickPaste") === "1",
    highlight: highlightSettingsFromPrefs(readUiPref("terminalSyntax"), readUiPref("terminalHighlightWords")),
  }));
  const terminalTheme = terminalThemes[terminalAppearance.palette === "follow" ? colorTheme : terminalAppearance.palette];
  const terminalFont = terminalFonts[terminalAppearance.font].family;
  const { cursorBlink, scrollbackLines } = settings.terminal;
  const { fontSize } = settings.appearance;
  const { highlight } = terminalAppearance;
  const terminalLook = useMemo<TerminalLook>(() => ({ theme: terminalTheme, fontFamily: terminalFont, fontSize, cursorBlink, scrollback: scrollbackLines, highlight }), [terminalTheme, terminalFont, fontSize, cursorBlink, scrollbackLines, highlight]);
  const updateTerminalAppearance = useCallback((next: TerminalPreferences) => {
    const appearance = { ...next, highlight: { ...next.highlight, words: cleanHighlightWords(next.highlight.words) } };
    writeUiPref("terminalFont", appearance.font);
    writeUiPref("terminalPalette", appearance.palette);
    writeUiPref("rightClickPaste", appearance.rightClickPaste ? "1" : "0");
    writeUiPref("terminalSyntax", appearance.highlight.mode);
    writeUiPref("terminalHighlightWords", JSON.stringify(appearance.highlight.words));
    setTerminalAppearance(appearance);
  }, []);
  const [themeSaving, setThemeSaving] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = colorTheme;
    document.documentElement.style.colorScheme = colorTheme;
    try { localStorage.setItem("mobarust-theme", settings.general.theme); } catch { /* Native settings still persist when browser storage is unavailable. */ }
  }, [colorTheme, settings.general.theme]);
  const settingsRef = useRef(settings);
  const zoomPersistTimerRef = useRef<number | null>(null);
  const [portableVaultStatus, setPortableVaultStatus] = useState<PortableVaultStatus | null>(null);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [connectFailures, setConnectFailures] = useState<ConnectFailureInfo[]>([]);
  const connectFailureCounterRef = useRef(0);
  const [credentialAsk, setCredentialAsk] = useState<{ spec: CredentialAskSpec; resolve: (answer: CredentialAnswer | null) => void } | null>(null);
  const askCredentials = useCallback((spec: CredentialAskSpec) => new Promise<CredentialAnswer | null>((resolve) => {
    setCredentialAsk((previous) => {
      previous?.resolve(null);
      return { spec, resolve };
    });
  }), []);
  const failedAttemptsRef = useRef(new Map<string, { request: SshConnectRequest; label?: string; origin?: TerminalOrigin }>());
  const [sessionListError, setSessionListError] = useState<SessionListProblem | null>(null);
  const [sessionNotice, setSessionNotice] = useState<SessionNotice | null>(null);
  const [closing, setClosing] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => typeof window === "undefined" || !window.matchMedia("(max-width: 720px)").matches);
  const [sidebarWidth, setSidebarWidth] = useState(() => clampSidebarWidth(Number(readUiPref("sidebarWidth") ?? 260)));
  const [sftpDockOpen, setSftpDockOpen] = useState(() => readUiPref("sftpDockOpen") !== "0");
  const sftpDockRef = useRef<HTMLDivElement>(null);
  const [railOpen, setRailOpen] = useState(() => readUiPref("railOpen") === "1");
  const [focusMode, setFocusMode] = useState(false);
  const [closedTabs, setClosedTabs] = useState<ReopenSpec[]>([]);
  const [tabColors, setTabColors] = useState<Record<string, string>>({});
  const [pinnedTabs, setPinnedTabs] = useState<string[]>([]);
  const pinnedTabsRef = useRef<string[]>([]);
  pinnedTabsRef.current = pinnedTabs;
  type TreeMenu = { kind: "folder"; path: string; x: number; y: number } | { kind: "session"; id: string; x: number; y: number } | { kind: "root"; x: number; y: number };
  const [treeMenu, setTreeMenu] = useState<TreeMenu | null>(null);
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number; inTerminal?: boolean } | null>(null);
  const pinTab = useCallback((id: string) => {
    pinnedTabsRef.current = [...pinnedTabsRef.current, id];
    setPinnedTabs(pinnedTabsRef.current);
  }, []);
  const [quickConnectType, setQuickConnectType] = useState<NewSessionType>("ssh");
  const { bookmarks: webBookmarks, save: saveWebBookmarks } = useWebBookmarks();
  const [editingWeb, setEditingWeb] = useState<WebBookmark | null>(null);
  const [detachedTabs, setDetachedTabs] = useState<string[]>([]);
  const [tabDrop, setTabDrop] = useState<{ id: string; after: boolean } | null>(null);
  const [terminalMenu, setTerminalMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  useEffect(() => {
    const open = (event: Event) => setTerminalMenu((event as CustomEvent<{ id: string; x: number; y: number }>).detail);
    const close = (event: Event) => { if (!(event.target instanceof Element && event.target.closest(".terminal-context-menu"))) setTerminalMenu(null); };
    const dismiss = () => setTerminalMenu(null);
    window.addEventListener("mobarust-terminal-menu", open);
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", dismiss);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("mobarust-terminal-menu", open);
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("resize", dismiss);
    };
  }, []);
  const chooseTerminalSyntax = (mode: SyntaxMode) => {
    updateTerminalAppearance({ ...terminalAppearance, highlight: { ...terminalAppearance.highlight, mode } });
    setSessionNotice(`Terminal colouring: ${mode === "default" ? "off" : mode}.`);
  };
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set(parsePinnedGroups(readUiPref("collapsedFolders"), 1000)));
  useEffect(() => {
    if (typeof sessionNotice !== "string") return;
    const timer = window.setTimeout(() => setSessionNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [sessionNotice]);
  useEffect(() => writeUiPref("collapsedFolders", JSON.stringify([...collapsedFolders])), [collapsedFolders]);
  const [pinnedGroups, setPinnedGroups] = useState<string[]>(() => parsePinnedGroups(readUiPref("pinnedGroups")));
  const updatePinnedGroups = useCallback((change: (current: string[]) => string[]) => setPinnedGroups((current) => {
    const next = change(current);
    writeUiPref("pinnedGroups", JSON.stringify(next));
    return next;
  }), []);
  const togglePinnedGroup = useCallback((path: string) => {
    if (!pinnedGroups.includes(path) && pinnedGroups.length >= MAX_PINNED_GROUPS) {
      setSessionNotice(`Up to ${MAX_PINNED_GROUPS} folders can be favorites. Remove one first.`);
      return;
    }
    updatePinnedGroups((current) => current.includes(path) ? current.filter((item) => item !== path) : [...current, path]);
  }, [pinnedGroups, updatePinnedGroups]);
  const [folderStyles, setFolderStyles] = useState<FolderStyles>(() => parseFolderStyles(readUiPref("folderStyles")));
  const [editingFolder, setEditingFolder] = useState<string | null>(null);
  useEffect(() => writeUiPref("folderStyles", JSON.stringify(folderStyles)), [folderStyles]);
  const [groupRun, setGroupRun] = useState<GroupRun | null>(null);
  const groupCancelRef = useRef(false);
  const [sessionImportOpen, setSessionImportOpen] = useState(false);
  const [groupPickScope, setGroupPickScope] = useState<{ path: string; ids: string[] } | null>(null);
  const [restoreTabs, setRestoreTabs] = useState(() => readUiPref("restoreTabs") === "1");
  const sessionsLoadedRef = useRef(!IS_TAURI);
  const sessionListRequestRef = useRef(0);
  const tabsRestoredRef = useRef(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [appVersion, setAppVersion] = useState(desktopPackage.version);
  const [sessionRows, setSessionRows] = useState<SessionListItem[]>(() => IS_TAURI ? [] : previewSavedSessions.map(toSessionListItem));
  const [recentOnly, setRecentOnly] = useState(false);
  const [savedSessions, setSavedSessions] = useState<SavedSession[]>(IS_TAURI ? [] : previewSavedSessions);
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
  const [batchEditorOpen, setBatchEditorOpen] = useState(false);
  const batchEditorButtonRef = useRef<HTMLButtonElement>(null);
  const [remotePath, setRemotePath] = useState(".");
  const [remoteEntries, setRemoteEntries] = useState<RemoteEntry[]>([]);
  const [remoteListingSessionId, setRemoteListingSessionId] = useState<string | null>(null);
  const [remoteDirectoryError, setRemoteDirectoryError] = useState<string | null>(null);
  const [editorDocs, setEditorDocs] = useState<RemoteEditorDoc[]>([]);
  const [activeEditorId, setActiveEditorId] = useState<string | null>(null);
  const editorDocsRef = useRef<RemoteEditorDoc[]>([]);
  editorDocsRef.current = editorDocs;
  const editorCounterRef = useRef(0);
  const [remoteEditorQuitBlocked, setRemoteEditorQuitBlocked] = useState(false);
  const [sftpStatus, setSftpStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [localDropActive, setLocalDropActive] = useState(false);
  const [transfers, setTransfers] = useState<SshTransferEvent[]>([]);
  const [tunnelDraft, setTunnelDraft] = useState<TunnelDraft | null>(null);
  const [remoteMonitor, setRemoteMonitor] = useState<RemoteMonitorSnapshot | null>(null);
  const [monitorBar, setMonitorBar] = useState(() => readUiPref("monitorBar") !== "0");
  const [remoteMonitorStatus, setRemoteMonitorStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [remoteMonitorError, setRemoteMonitorError] = useState<string | null>(null);
  const [remoteMonitorLive, setRemoteMonitorLive] = useState(false);
  const [remoteMonitorIntervalSeconds, setRemoteMonitorIntervalSeconds] = useState<number>(30);
  const remoteMonitorRequestRef = useRef<{ requestId: number; sessionId: string } | null>(null);
  const remoteMonitorRequestSequenceRef = useRef(0);
  const remoteMonitorGenerationRef = useRef(0);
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
  const terminalInstancesRef = useRef(new Map<string, { terminal: Terminal; searchAddon: SearchAddon }>());
  const selectedTerminalIdRef = useRef("");
  const terminalTabsRef = useRef(terminalTabs);
  const terminalConnectedAtRef = useRef(new Map<string, number>());
  const closeTerminalRef = useRef<(id: string) => void>(() => undefined);
  const broadcastTargetsRef = useRef<readonly string[] | null>(null);
  const broadcastPausedRef = useRef(false);
  const macroRecordingRef = useRef<MacroRecordingState | null>(macroRecording);
  const macroCancelRef = useRef(false);
  const macroRunRef = useRef<{ title: string; step: number; total: number; targets: string[] } | null>(null);
  const terminalAuditStateRef = useRef(new Map<string, TerminalStatus>());
  const terminalGenerationsRef = useRef(new Map<string, number>());
  const terminalBellAtRef = useRef(new Map<string, number>());
  const transferAuditStateRef = useRef(new Map<string, TransferState>());
  const splitResizeRef = useRef<{ direction: Exclude<SplitDirection, "none">; frame: HTMLElement; path: SplitPath } | null>(null);
  terminalTabsRef.current = terminalTabs;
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

  const stopBroadcast = useCallback((notice = "Broadcast stopped. Queued broadcast input was cancelled.") => {
    if (!broadcastTargetsRef.current) return;
    setBroadcast(null);
    setSessionNotice(notice);
  }, [setBroadcast]);

  const requestTerminalFocus = useCallback((workspaceId: string) => {
    const instance = terminalInstancesRef.current.get(workspaceId);
    if (!instance) return;
    focusConnectedTerminal(instance.terminal, () =>
      selectedTerminalIdRef.current === workspaceId
      && terminalInstancesRef.current.get(workspaceId) === instance
      && terminalAuditStateRef.current.get(workspaceId) === "connected",
    );
  }, []);

  const showTerminalTab = useCallback((id: string) => {
    if (broadcastTargetsRef.current?.includes(id)) {
      setBroadcastFocusId(id);
    } else {
      stopBroadcast();
      setActiveTerminalId(id);
      setTerminalLayout({ kind: "pane", terminalId: id });
    }
    setActiveView("terminal");
    // Opening a tab means typing in it next, even when a search box opened it.
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && !focused.closest("dialog")) focused.blur();
    window.requestAnimationFrame(() => requestTerminalFocus(id));
  }, [requestTerminalFocus, stopBroadcast]);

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
  }, []);

  const focusedTerminalId = activeBroadcastTargets ? broadcastFocusId : activeTerminalId;
  const activeTerminal = terminalTabs.find((terminal) => terminal.id === focusedTerminalId) ?? terminalTabs[0];
  const selectedTerminalId = activeTerminal?.id ?? "";
  selectedTerminalIdRef.current = selectedTerminalId;
  const remoteSessionId = activeTerminal?.remoteSessionId ?? null;
  remoteSessionIdRef.current = remoteSessionId;
  const remoteProtocol = activeTerminal?.remoteProtocol ?? null;
  const remoteHost = activeTerminal?.remoteHost ?? null;
  const terminalStatus = activeTerminal?.status ?? "closed";
  const kubeconfig = activeTerminal && !activeTerminal.remoteProtocol ? kubeconfigOfTab(activeTerminal.localTarget.environment) : null;
  const hasSshSession = remoteProtocol === "ssh" && !!remoteSessionId;
  const sftpDockVisible = hasSshSession && sftpDockOpen && activeView === "terminal" && !focusMode && !broadcastEnabled;
  const isFtp = remoteProtocol === "ftp" && !!remoteSessionId;
  const filesInTab = isFtp && activeView === "terminal";
  const remoteFilesVisible = sftpDockVisible || filesInTab || ((hasSshSession || isFtp) && activeView === "files");

  const toggleSftpDock = () => {
    setSftpDockOpen(!sftpDockOpen);
    writeUiPref("sftpDockOpen", sftpDockOpen ? "0" : "1");
  };

  useEffect(() => {
    remoteFileOpenRequestRef.current += 1;
  }, [remoteSessionId]);

  useEffect(() => {
    if (!activeTerminalId && activeTerminal) setActiveTerminalId(activeTerminal.id);
    if (activeTerminal && terminalLayout.kind === "pane" && !terminalLayout.terminalId) {
      setTerminalLayout({ kind: "pane", terminalId: activeTerminal.id });
    }
  }, [activeTerminal, activeTerminalId, terminalLayout]);

  const startNewTerminal = useCallback((target: LocalTerminalTarget = { type: "default" }, label?: string, savedId?: string) => {
    const terminal = createWorkspaceTerminal({
      label: label ?? (target.type === "wsl" ? `WSL · ${target.distribution}` : localShellLabel(target) ?? "local shell"),
      localTarget: target,
      savedId,
      // A cluster's name says more than the shell's own title.
      pinnedLabel: Boolean(kubeconfigOfTab(target.environment) || (target.type === "wsl" && savedId)) || undefined,
    });
    setTerminalTabs((current) => [...current, terminal]);
    setConnectionError(null);
    setSessionNotice(null);
    showTerminalTab(terminal.id);
    return terminal.id;
  }, [showTerminalTab]);

  const openWebTab = useCallback((url: string, title: string) => {
    if (isLinuxApp()) {
      // GTK cannot lay a page over part of the window, so it gets its own.
      invoke("browser_open", { url, title }).catch((error) => setConnectionError(String(error)));
      return;
    }
    const terminal = createWorkspaceTerminal({ label: title, webUrl: url, remoteProtocol: null });
    setTerminalTabs((current) => [...current, { ...terminal, status: "connected" }]);
    setConnectionError(null);
    showTerminalTab(terminal.id);
  }, [showTerminalTab]);

  const startExplicitShell = useCallback((shell: LocalShellChoice) => {
    const isWindowsShell = shell === "powershell" || shell === "cmd";
    const isWindows = navigator.platform.includes("Win");
    if (isWindowsShell !== isWindows) {
      setSessionNotice(`${shell === "powershell" ? "PowerShell" : shell} is available only in its supported desktop runtime.`);
      setPaletteOpen(false);
      return;
    }
    startNewTerminal({ type: "default", shell }, shell === "powershell" ? "PowerShell" : shell);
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
    setConnectionError("Open an SSH session before opening SFTP.");
    setQuickConnectOpen(true);
  }, [remoteProtocol, remoteSessionId]);

  const startMacroRecording = useCallback(() => {
    if (!selectedTerminalId || !activeTerminal || !hasTerminal(remoteProtocol)) return;
    if (macroRunRef.current) {
      setConnectionError("Stop the running macro before recording terminal input.");
      return;
    }
    if (!nativeTerminalIdsRef.current.has(selectedTerminalId)) {
      setConnectionError("The selected terminal is not ready for recording yet.");
      return;
    }
    const next = { terminalId: selectedTerminalId, terminalLabel: activeTerminal.label, actions: [], textBytes: 0 };
    macroRecordingRef.current = next;
    setMacroRecording(next);
    setRecordedMacroDraft(null);
    setConnectionError(null);
    setSessionNotice(`Recording input from “${activeTerminal.label}”. Stop recording to review it as a macro.`);
  }, [activeTerminal, remoteProtocol, selectedTerminalId]);

  const stopMacroRecording = useCallback(() => {
    const recording = macroRecordingRef.current;
    if (!recording) return;
    macroRecordingRef.current = null;
    setMacroRecording(null);
    const draft = createRecordedMacroDraft(recording, crypto.randomUUID());
    if (!draft) {
      setSessionNotice("Macro recording stopped without captured input.");
      return;
    }
    setRecordedMacroDraft(draft);
    setMacrosOpen(true);
    setSessionNotice(`Captured ${recording.actions.length} bounded macro action${recording.actions.length === 1 ? "" : "s"}. Review before saving.`);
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
      stopBroadcast(`Broadcast stopped because “${terminal?.label ?? "a target"}” lost its connection. Select ready terminals to start again.`);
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
      else terminalInstancesRef.current.get(workspaceId)?.terminal.writeln("\r\n\x1b[2mSession ended. Press Enter to close this tab.\x1b[0m");
    }
    if (!protocol || previous === status) return;
    if (status === "connected") recordAudit("connectionSucceeded", protocol);
    if (status === "error") recordAudit("connectionFailed", protocol);
    if (status === "closed") recordAudit("disconnected", protocol);
  }, [recordAudit, requestTerminalFocus, stopBroadcast]);

  const handleTerminalTitle = useCallback((workspaceId: string, title: string) => {
    const safeTitle = sanitizeTerminalTitle(title);
    if (!safeTitle) return;
    // Shells send the same title again with every prompt.
    setTerminalTabs((current) => current.some((terminal) => terminal.id === workspaceId && !terminal.pinnedLabel && terminal.label !== safeTitle)
      ? current.map((terminal) => terminal.id === workspaceId ? { ...terminal, label: safeTitle } : terminal)
      : current);
  }, []);

  const renameTerminal = useCallback(async (workspaceId: string) => {
    const current = terminalTabsRef.current.find((terminal) => terminal.id === workspaceId);
    if (!current) return;
    const next = await promptText("Tab name (leave empty to follow the shell title)", current.label);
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
      if (index < 0 || target < 0 || target >= tabs.length) return tabs;
      const next = [...tabs];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }, []);

  const detachTab = useCallback(async (workspaceId: string, at?: { x: number; y: number }) => {
    const nativeId = nativeTerminalIdsRef.current.get(workspaceId);
    const tab = terminalTabs.find((item) => item.id === workspaceId);
    const instance = terminalInstancesRef.current.get(workspaceId);
    if (!IS_TAURI || !nativeId || !tab || !instance) {
      setConnectionError("Wait until this tab is connected, then move it to its own window.");
      return;
    }
    const buffer = instance.terminal.buffer.active;
    const lines: string[] = [];
    for (let row = Math.max(0, buffer.length - 300); row < buffer.length; row += 1) lines.push(buffer.getLine(row)?.translateToString(true) ?? "");
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    const info: DetachedInfo = {
      nativeId,
      protocol: tab.remoteProtocol === "ssh" || tab.remoteProtocol === "telnet" || tab.remoteProtocol === "serial" ? tab.remoteProtocol : null,
      title: tab.label,
      seed: lines.join("\n"),
      ...terminalLook,
    };
    try {
      window.localStorage.setItem(DETACH_STORAGE_PREFIX + detachKey(nativeId), JSON.stringify(info));
      await invoke("terminal_detach", { terminalId: nativeId, title: tab.label, x: at?.x ?? null, y: at?.y ?? null });
      setDetachedTabs((current) => (current.includes(workspaceId) ? current : [...current, workspaceId]));
    } catch (error) {
      setConnectionError(error instanceof Error ? error.message : typeof error === "string" ? error : "The tab could not be moved to its own window.");
    }
  }, [terminalLook, terminalTabs]);

  // Terminals in their own window follow Settings too.
  const anyDetached = detachedTabs.length > 0;
  useEffect(() => {
    if (IS_TAURI && anyDetached) void emit(TERMINAL_LOOK_EVENT, terminalLook).catch((error) => setConnectionError(`Separate terminal windows keep their old look: ${String(error)}`));
  }, [anyDetached, terminalLook]);

  // Terminal text handed to a window of an earlier run is of no use any more.
  useEffect(() => {
    for (const key of Object.keys(window.localStorage)) if (key.startsWith(DETACH_STORAGE_PREFIX)) window.localStorage.removeItem(key);
  }, []);

  const reattachTab = useCallback((workspaceId: string) => {
    const nativeId = nativeTerminalIdsRef.current.get(workspaceId);
    if (nativeId) {
      window.localStorage.removeItem(DETACH_STORAGE_PREFIX + detachKey(nativeId));
      void invoke("terminal_reattach", { terminalId: nativeId }).catch(() => undefined);
    }
    setDetachedTabs((current) => current.filter((id) => id !== workspaceId));
  }, []);

  useEffect(() => {
    if (!IS_TAURI) return;
    let stop: UnlistenFn | null = null;
    let disposed = false;
    void listen<string>("tab://reattached", (event) => {
      const entry = [...nativeTerminalIdsRef.current.entries()].find(([, nativeId]) => detachKey(nativeId) === event.payload);
      if (!entry) return;
      window.localStorage.removeItem(DETACH_STORAGE_PREFIX + detachKey(entry[1]));
      setDetachedTabs((current) => current.filter((id) => id !== entry[0]));
      window.localStorage.removeItem(DETACH_STORAGE_PREFIX + event.payload);
    }).then((unlisten) => { if (disposed) unlisten(); else stop = unlisten; });
    return () => { disposed = true; stop?.(); };
  }, []);

  const moveTerminalTo = useCallback((id: string, targetId: string, after: boolean) => {
    setTerminalTabs((tabs) => {
      const moving = tabs.find((terminal) => terminal.id === id);
      const rest = tabs.filter((terminal) => terminal.id !== id);
      const target = rest.findIndex((terminal) => terminal.id === targetId);
      if (!moving || target < 0) return tabs;
      return [...rest.slice(0, after ? target + 1 : target), moving, ...rest.slice(after ? target + 1 : target)];
    });
  }, []);

  const TEAR_OFF_DISTANCE = 90;
  const REORDER_SLACK = 14;
  const startTabDrag = useCallback((event: ReactPointerEvent, id: string) => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest(".terminal-tab-close"))) return;
    // Switch on press, as browsers do, instead of waiting for the button to come up.
    showTerminalTab(id);
    const startX = event.clientX;
    const source = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    let ghost: HTMLElement | null = null;
    let active = false;
    let drop: { id: string; after: boolean } | null = null;
    let tearOff = false;
    const isTearOff = (point: { clientX: number; clientY: number }) => {
      const bar = source?.parentElement?.getBoundingClientRect();
      const outside = point.clientX < 0 || point.clientY < 0 || point.clientX > window.innerWidth || point.clientY > window.innerHeight;
      return outside || (bar != null && Math.abs(point.clientY - (bar.top + bar.height / 2)) > TEAR_OFF_DISTANCE);
    };
    const inStrip = (point: { clientY: number }) => {
      const bar = source?.parentElement?.getBoundingClientRect();
      return bar != null && point.clientY >= bar.top - REORDER_SLACK && point.clientY <= bar.bottom + REORDER_SLACK;
    };
    const onMove = (move: PointerEvent) => {
      if (!active && Math.abs(move.clientX - startX) < 6) return;
      if (!active) {
        active = true;
        document.body.classList.add("tab-dragging");
        // Capture only once a real drag starts (so plain clicks still reach the tab's own button),
        // and keep receiving moves after the pointer leaves the window for another monitor.
        try { source?.setPointerCapture(event.pointerId); } catch { /* capture is optional */ }
        if (source) {
          const rect = source.getBoundingClientRect();
          ghost = source.cloneNode(true) as HTMLElement;
          ghost.classList.add("tab-drag-ghost");
          ghost.removeAttribute("data-tab-id");
          ghost.style.width = `${rect.width}px`;
          ghost.style.height = `${rect.height}px`;
          document.body.appendChild(ghost);
          source.classList.add("tab-drag-source");
        }
      }
      if (ghost && source) {
        const bar = source.parentElement?.getBoundingClientRect();
        const rect = source.getBoundingClientRect();
        const half = ghost.offsetWidth / 2;
        const minLeft = (bar?.left ?? 0);
        const maxLeft = (bar?.right ?? window.innerWidth) - ghost.offsetWidth;
        const tearing = IS_TAURI && isTearOff(move);
        // In the strip the ghost slides along the line only; once pulled away it follows the pointer freely.
        const freeLeft = Math.min(window.innerWidth - ghost.offsetWidth, Math.max(0, move.clientX - half));
        const freeTop = Math.min(window.innerHeight - rect.height, Math.max(0, move.clientY - rect.height / 2));
        ghost.style.left = `${tearing ? freeLeft : Math.min(maxLeft, Math.max(minLeft, move.clientX - half))}px`;
        ghost.style.top = `${tearing ? freeTop : rect.top}px`;
        // Dragging near an edge can make the browser scroll the page; keep it pinned.
        const scroller = document.scrollingElement;
        if (scroller && (scroller.scrollLeft !== 0 || scroller.scrollTop !== 0)) scroller.scrollTo(0, 0);
      }
      // Pick the slot from the pointer's horizontal position alone, so the first and last
      // slots are reachable from anywhere past the ends of the strip.
      tearOff = IS_TAURI && isTearOff(move);
      ghost?.classList.toggle("tearing", tearOff);
      // Pulling up or down never reorders: only a pointer inside the strip picks a slot.
      if (tearOff || !inStrip(move)) { drop = null; setTabDrop(null); return; }
      const others = [...(source?.parentElement?.querySelectorAll<HTMLElement>(".terminal-tab[data-tab-id]") ?? [])].filter((tab) => tab.dataset.tabId !== id);
      if (others.length === 0) { drop = null; setTabDrop(null); return; }
      const before = others.find((tab) => { const box = tab.getBoundingClientRect(); return move.clientX < box.left + box.width / 2; });
      const target = before ?? others[others.length - 1];
      drop = { id: target.dataset.tabId ?? "", after: !before };
      setTabDrop(drop);
    };
    const finish = (up?: Event) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      document.body.classList.remove("tab-dragging");
      ghost?.remove();
      source?.classList.remove("tab-drag-source");
      if (active) {
        if (tearOff && up instanceof PointerEvent && up.type === "pointerup") void detachTab(id, { x: up.screenX, y: up.screenY });
        else if (drop) moveTerminalTo(id, drop.id, drop.after);
      }
      setTabDrop(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }, [detachTab, moveTerminalTo, showTerminalTab]);

  const handleTerminalBell = useCallback((workspaceId: string) => {
    const now = Date.now();
    const previous = terminalBellAtRef.current.get(workspaceId) ?? 0;
    if (now - previous < 1000) return;
    terminalBellAtRef.current.set(workspaceId, now);
    const terminal = terminalTabsRef.current.find((item) => item.id === workspaceId);
    setSessionNotice(`Terminal bell · ${terminal?.label ?? "terminal"}`);
  }, []);

  const handleNativeTerminalId = useCallback((workspaceId: string, terminalId: string | null) => {
    if (nativeTerminalIdsRef.current.get(workspaceId) !== (terminalId ?? undefined)) terminalGenerationsRef.current.set(workspaceId, (terminalGenerationsRef.current.get(workspaceId) ?? 0) + 1);
    if (terminalId) nativeTerminalIdsRef.current.set(workspaceId, terminalId);
    else nativeTerminalIdsRef.current.delete(workspaceId);
  }, []);

  const reconnectSerial = useCallback(async () => {
    if (remoteProtocol !== "serial" || !remoteSessionId) return;
    setConnectionError(null);
    try {
      await invoke("serial_reconnect", { terminalId: remoteSessionId });
      setSessionNotice("Serial reconnect requested. The device remains local and unencrypted.");
    } catch (error) {
      setConnectionError(String(error));
    }
  }, [remoteProtocol, remoteSessionId]);

  const reconnectTelnet = useCallback(async () => {
    if (remoteProtocol !== "telnet" || !remoteSessionId) return;
    setConnectionError(null);
    try {
      await invoke("telnet_reconnect", { terminalId: remoteSessionId });
      setSessionNotice("Telnet reconnect requested. Traffic remains unencrypted.");
    } catch (error) {
      setConnectionError(String(error));
    }
  }, [remoteProtocol, remoteSessionId]);

  const handleTerminalReady = useCallback((workspaceId: string, terminal: Terminal, searchAddon: SearchAddon) => {
    terminalInstancesRef.current.set(workspaceId, { terminal, searchAddon });
  }, []);

  const handleTerminalDisposed = useCallback((workspaceId: string) => {
    terminalGenerationsRef.current.set(workspaceId, (terminalGenerationsRef.current.get(workspaceId) ?? 0) + 1);
    terminalInstancesRef.current.delete(workspaceId);
    terminalBellAtRef.current.delete(workspaceId);
  }, []);

  const handleSearchResults = useCallback((workspaceId: string, resultIndex: number, resultCount: number) => {
    if (workspaceId === selectedTerminalIdRef.current) setTerminalSearchResult({ resultIndex, resultCount });
  }, []);

  const writeTerminalInput = useCallback((workspaceId: string, terminalId: string, data: string, beforeSend?: () => void, broadcast?: readonly string[]) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === workspaceId);
    if (!terminal) return Promise.reject(new Error("terminal target no longer exists"));
    if (terminalAuditStateRef.current.get(workspaceId) !== "connected") return Promise.reject(new Error("terminal is not ready; input was not sent"));
    if (terminal.remoteProtocol === "rdp" || terminal.remoteProtocol === "vnc") {
      return Promise.reject(new Error("broadcast text input is not available for remote desktop sessions"));
    }
    const command = terminal.remoteProtocol === "ssh" ? "ssh_write" : terminal.remoteProtocol === "telnet" ? "telnet_write" : terminal.remoteProtocol === "serial" ? "serial_write" : "terminal_write";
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
        setConnectionError("Macro recording stopped at its safe 64-action/64 KiB limit. Captured actions are open for review; input that exceeded the limit was not captured.");
      } else {
        setConnectionError("Macro recording stopped at its safe 64-action/64 KiB limit before any action was captured. The input that exceeded the limit was not captured.");
      }
      return;
    }
    if (next === recording) return;
    macroRecordingRef.current = next;
    setMacroRecording(next);
  }, []);

  const handleTerminalInput = useCallback((workspaceId: string, terminalId: string, data: string, fromUser: boolean | undefined) => {
    const state = terminalAuditStateRef.current.get(workspaceId);
    if (state === "closed" || state === "error") {
      if (data === "\r") closeTerminalRef.current(workspaceId);
      return;
    }
    if (!terminalId) return;
    const protocol = terminalTabsRef.current.find((item) => item.id === workspaceId)?.remoteProtocol;
    if (!fromUser && state === "starting" && (!protocol || protocol === "mosh")) {
      // Windows asks for the cursor position first and holds the program back until
      // xterm answers. That can come before the tab counts as connected.
      invoke("terminal_write", { terminalId, data }).catch((error) => setConnectionError(`Terminal input failed. ${String(error)}`));
      return;
    }
    if (fromUser === undefined && broadcastTargetsRef.current) {
      setConnectionError("Broadcast cannot identify keyboard input. Stop broadcast to continue typing in one terminal.");
      return;
    }
    const broadcast = fromUser ? broadcastTargetsRef.current : null;
    if (broadcast && (broadcastPausedRef.current || !broadcast.includes(workspaceId))) return;
    const selectedTargets = broadcast ?? [workspaceId];
    const targetIds = [...new Set(selectedTargets)];
    if (targetIds.length === 0) {
      setConnectionError("Broadcast is active but no target terminal is selected. Input was not sent.");
      return;
    }
    const targets = targetIds.map((targetId) => ({
      workspaceId: targetId,
      nativeId: targetId === workspaceId ? terminalId : nativeTerminalIdsRef.current.get(targetId),
    }));
    const unavailable = targets.filter((target) => !target.nativeId || terminalAuditStateRef.current.get(target.workspaceId) !== "connected");
    if (unavailable.length > 0) {
      if (broadcast) pauseBroadcast(broadcast);
      setConnectionError(`Input was not sent: ${unavailable.length} selected terminal${unavailable.length === 1 ? " is" : "s are"} not ready.`);
      return;
    }
    if (fromUser) recordTerminalInput(workspaceId, data);
    void settleTerminalWrites(targets.map((target) => writeTerminalInput(target.workspaceId, target.nativeId!, data, undefined, broadcast ?? undefined)))
      .catch((error) => {
        if (broadcast && broadcastTargetsRef.current !== broadcast) return;
        if (broadcast) pauseBroadcast(broadcast);
        const detail = error instanceof Error ? error.message : String(error);
        setConnectionError(broadcast ? `Some selected terminals may have received part of the input. ${detail}` : `Terminal input failed. ${detail}`);
      });
  }, [pauseBroadcast, recordTerminalInput, writeTerminalInput]);

  const handleTerminalPaste = useCallback(async (workspaceId: string, nativeId: string | null, input: TerminalPasteSource, confirmationEnabled: boolean) => {
    const approve = (data: string) => shouldConfirmTerminalPaste(data, confirmationEnabled)
      ? confirmAction("This paste contains multiple lines. The receiving shells may execute them. Send to the selected terminals?")
      : Promise.resolve(true);
    if (!IS_TAURI) return typeof input !== "string" || !await approve(input);
    const broadcast = broadcastTargetsRef.current;
    if (broadcast && (broadcastPausedRef.current || !broadcast.includes(workspaceId))) return true;
    const targetIds = [...new Set(broadcast ?? [workspaceId])];
    const source = terminalInstancesRef.current.get(workspaceId)?.terminal;
    const terminals = new Map(targetIds.map((id) => [id, terminalInstancesRef.current.get(id)?.terminal]));
    const lifecycle = pinMacroTargets([workspaceId, ...targetIds], nativeTerminalIdsRef.current, terminalGenerationsRef.current);
    const currentTargets = () => {
      if (!lifecycle || !macroTargetsStillBound(lifecycle, nativeTerminalIdsRef.current, terminalGenerationsRef.current) || lifecycle.some(({ workspaceId: id }) => terminalAuditStateRef.current.get(id) !== "connected")) return null;
      if (!nativeId || !source || broadcast !== broadcastTargetsRef.current || broadcastPausedRef.current || nativeTerminalIdsRef.current.get(workspaceId) !== nativeId || terminalInstancesRef.current.get(workspaceId)?.terminal !== source) return null;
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
        return Boolean(data && currentTargets()) && await approve(data);
      });
      if (data === "") return true;
      if (!targets || data === undefined) {
        setSessionNotice("Paste cancelled or its selected terminals changed. No input was sent.");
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
      setConnectionError(`Terminal paste failed: ${String(error)}${dispatchStarted ? " Some selected terminals may have received it. Check before retrying." : ""}`);
    }
    return true;
  }, [pauseBroadcast, recordTerminalInput, writeTerminalInput]);

  const findTerminalMatch = useCallback((direction: "next" | "previous" | "typed") => {
    const instance = terminalInstancesRef.current.get(selectedTerminalIdRef.current);
    const term = terminalSearchQuery.trim();
    if (!instance || !term) {
      instance?.searchAddon.clearDecorations();
      setTerminalSearchResult({ resultIndex: -1, resultCount: 0 });
      return;
    }
    const options = {
      caseSensitive: terminalSearchCaseSensitive,
      decorations: {
        matchBackground: "#3b5148",
        matchBorder: "#7b987e",
        matchOverviewRuler: "#7b987e",
        activeMatchBackground: "#e8b45c",
        activeMatchBorder: "#f5d28f",
        activeMatchColorOverviewRuler: "#e8b45c",
      },
    };
    if (direction === "previous") instance.searchAddon.findPrevious(term, options);
    // While typing, a match that still fits stays selected.
    else instance.searchAddon.findNext(term, { ...options, incremental: direction === "typed" });
  }, [terminalSearchCaseSensitive, terminalSearchQuery]);

  const closeTerminalSearch = useCallback(() => {
    terminalInstancesRef.current.get(selectedTerminalIdRef.current)?.searchAddon.clearDecorations();
    setTerminalSearchOpen(false);
    setTerminalSearchResult({ resultIndex: -1, resultCount: 0 });
  }, []);

  const copyTerminalSelection = useCallback(async () => {
    const selection = terminalInstancesRef.current.get(selectedTerminalIdRef.current)?.terminal.getSelection() ?? "";
    if (!selection) {
      setConnectionError("Select terminal text before copying.");
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(selection);
        setSessionNotice("Terminal selection copied explicitly.");
      } else {
        setSessionNotice(null);
        await promptText("Copy this terminal selection", selection, { multiline: true, readOnly: true });
      }
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Terminal selection could not be copied: ${String(error)}`);
    }
  }, []);

  const saveTerminalOutput = useCallback(async (id = selectedTerminalIdRef.current) => {
    const terminal = terminalInstancesRef.current.get(id)?.terminal;
    if (!terminal || !IS_TAURI) {
      setConnectionError("Open a text terminal in the desktop app to save its output.");
      return;
    }
    try {
      const text = terminalBufferText(terminal.buffer.active);
      if (!text) {
        setSessionNotice("This terminal has no text to save.");
        return;
      }
      const label = terminalTabsRef.current.find((item) => item.id === id)?.label || "Terminal";
      if (await invoke<boolean>("local_export_text", { suggestedName: `${label}.txt`, text })) {
        setConnectionError(null);
        setSessionNotice("Terminal output saved to a local text file.");
      }
    } catch (error) {
      setConnectionError(`Could not save terminal output. ${String(error)}`);
    }
  }, []);

  const clearTerminalScrollback = useCallback(() => {
    const instance = terminalInstancesRef.current.get(selectedTerminalIdRef.current);
    if (!instance) return;
    instance.searchAddon.clearDecorations();
    instance.terminal.clearSelection();
    instance.terminal.clear();
    setTerminalSearchResult({ resultIndex: -1, resultCount: 0 });
    setSessionNotice("Cleared the active terminal scrollback. The process remains connected.");
  }, []);

  useEffect(() => {
    setTerminalSearchResult({ resultIndex: -1, resultCount: 0 });
    // An empty box clears the marks of the last search.
    if (terminalSearchOpen) findTerminalMatch("typed");
  }, [findTerminalMatch, selectedTerminalId, terminalSearchOpen, terminalSearchQuery]);

  const rememberClosed = useCallback((terminal: WorkspaceTerminal | undefined) => {
    if (!terminal) return;
    const spec = terminal.reopen ?? (terminal.remoteProtocol ? null : { kind: "local" as const, target: terminal.localTarget, label: terminal.label, savedId: terminal.savedId });
    if (spec) setClosedTabs((current) => pushClosed(current, spec));
  }, []);

  const closeOtherTerminals = useCallback((keepId: string) => {
    if (!terminalTabs.some((terminal) => terminal.id === keepId)) return;
    const kept = terminalTabs.filter((terminal) => terminal.id === keepId || pinnedTabsRef.current.includes(terminal.id));
    const keptIds = kept.map((terminal) => terminal.id);
    for (const terminal of terminalTabs) {
      if (keptIds.includes(terminal.id)) continue;
      rememberClosed(terminal);
      nativeTerminalIdsRef.current.delete(terminal.id);
      terminalAuditStateRef.current.delete(terminal.id);
      terminalGenerationsRef.current.delete(terminal.id);
    }
    setBroadcastTargetIds((current) => current.filter((id) => keptIds.includes(id)));
    if (broadcastTargetsRef.current?.some((id) => !keptIds.includes(id))) stopBroadcast();
    setTerminalTabs(kept);
    setActiveTerminalId(keepId);
    setTerminalLayout({ kind: "pane", terminalId: keepId });
  }, [rememberClosed, stopBroadcast, terminalTabs]);

  const closeTerminal = useCallback((workspaceId: string) => {
    const tabs = terminalTabsRef.current;
    const closingIndex = tabs.findIndex((terminal) => terminal.id === workspaceId);
    if (closingIndex < 0) return;
    if (pinnedTabsRef.current.includes(workspaceId)) {
      setSessionNotice("This tab is pinned. Unpin it from the tab menu before closing it.");
      return;
    }
    rememberClosed(tabs[closingIndex]);
    nativeTerminalIdsRef.current.delete(workspaceId);
    terminalAuditStateRef.current.delete(workspaceId);
    terminalGenerationsRef.current.delete(workspaceId);
    terminalConnectedAtRef.current.delete(workspaceId);
    setBroadcastTargetIds((current) => current.filter((id) => id !== workspaceId));
    if (broadcastTargetsRef.current?.includes(workspaceId)) stopBroadcast();
    const remaining = tabs.filter((terminal) => terminal.id !== workspaceId);
    terminalTabsRef.current = remaining;
    setTerminalTabs(remaining);
    const layout = removeLayoutNode(terminalLayout, workspaceId);
    const nextId = activeTerminalId !== workspaceId ? activeTerminalId
      : layout ? layoutTerminalIds(layout)[0]
        : remaining[Math.min(closingIndex, remaining.length - 1)]?.id ?? "";
    setTerminalLayout((current) => removeLayoutNode(current, workspaceId) ?? { kind: "pane", terminalId: nextId });
    setActiveTerminalId(nextId);
    window.requestAnimationFrame(() => requestTerminalFocus(nextId));
  }, [activeTerminalId, rememberClosed, requestTerminalFocus, stopBroadcast, terminalLayout]);
  closeTerminalRef.current = closeTerminal;

  const closeAllTerminals = useCallback(() => {
    const kept = terminalTabsRef.current.filter((terminal) => pinnedTabsRef.current.includes(terminal.id));
    for (const terminal of terminalTabsRef.current) {
      if (kept.includes(terminal)) continue;
      rememberClosed(terminal);
      nativeTerminalIdsRef.current.delete(terminal.id);
      terminalAuditStateRef.current.delete(terminal.id);
      terminalGenerationsRef.current.delete(terminal.id);
      terminalConnectedAtRef.current.delete(terminal.id);
    }
    const keptIds = kept.map((terminal) => terminal.id);
    setBroadcastTargetIds((current) => current.filter((id) => keptIds.includes(id)));
    if (broadcastTargetsRef.current?.some((id) => !keptIds.includes(id))) stopBroadcast();
    terminalTabsRef.current = kept;
    setTerminalTabs(kept);
    const nextId = kept[0]?.id ?? "";
    setActiveTerminalId(nextId);
    setTerminalLayout({ kind: "pane", terminalId: nextId });
  }, [rememberClosed, stopBroadcast]);

  const togglePinTab = useCallback((id: string) => {
    const pinned = pinnedTabsRef.current.includes(id);
    const next = pinned ? pinnedTabsRef.current.filter((item) => item !== id) : [...pinnedTabsRef.current, id];
    pinnedTabsRef.current = next;
    setPinnedTabs(next);
    if (pinned) return;
    const tabs = terminalTabsRef.current;
    const reordered = [...tabs.filter((tab) => next.includes(tab.id)), ...tabs.filter((tab) => !next.includes(tab.id))];
    terminalTabsRef.current = reordered;
    setTerminalTabs(reordered);
  }, []);

  const toggleWindowFullscreen = useCallback(async () => {
    try {
      if (IS_TAURI) {
        const current = getCurrentWindow();
        await current.setFullscreen(!(await current.isFullscreen()));
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch (error) {
      setConnectionError(`Fullscreen is not available here. ${String(error)}`);
    }
  }, []);

  const printTerminalOutput = useCallback((id: string) => {
    const terminal = terminalInstancesRef.current.get(id)?.terminal;
    const text = terminal ? terminalBufferText(terminal.buffer.active) : "";
    if (!text) {
      setSessionNotice("This terminal has no text to print.");
      return;
    }
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;";
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    const view = frame.contentWindow;
    if (!doc || !view) {
      frame.remove();
      return;
    }
    const pre = doc.createElement("pre");
    pre.textContent = text;
    pre.style.cssText = "font:11px Consolas,monospace;white-space:pre-wrap;word-break:break-all;margin:0;";
    doc.body.appendChild(pre);
    view.addEventListener("afterprint", () => frame.remove());
    view.focus();
    view.print();
  }, []);

  const cycleTerminal = useCallback((direction: 1 | -1) => {
    if (terminalTabs.length < 2) return;
    const index = Math.max(0, terminalTabs.findIndex((terminal) => terminal.id === selectedTerminalId));
    const nextIndex = (index + direction + terminalTabs.length) % terminalTabs.length;
    const nextId = terminalTabs[nextIndex].id;
    showTerminalTab(nextId);
    window.requestAnimationFrame(() => requestTerminalFocus(nextId));
  }, [requestTerminalFocus, selectedTerminalId, showTerminalTab, terminalTabs]);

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

  const openSplit = useCallback((direction: Exclude<SplitDirection, "none">) => {
    const firstId = selectedTerminalId;
    if (!firstId) {
      startNewTerminal();
      return;
    }
    if (broadcastTargetsRef.current) {
      stopBroadcast();
      setActiveTerminalId(firstId);
    }
    const visibleIds = new Set(layoutTerminalIds(terminalLayout));
    let second = terminalTabs.find((terminal) => terminal.id !== firstId && !visibleIds.has(terminal.id));
    if (!second) {
      second = createWorkspaceTerminal();
      setTerminalTabs((current) => [...current, second!]);
    }
    const newSplit: TerminalLayoutNode = { kind: "split", direction, ratio: 50, first: { kind: "pane", terminalId: firstId }, second: { kind: "pane", terminalId: second.id } };
    setTerminalLayout((current) => {
      const path = findLayoutPath(current, firstId);
      return path ? replaceLayoutNode(current, path, newSplit) : newSplit;
    });
    setActiveView("terminal");
    const secondId = second.id;
    setActiveTerminalId(secondId);
    window.requestAnimationFrame(() => requestTerminalFocus(secondId));
  }, [requestTerminalFocus, selectedTerminalId, startNewTerminal, stopBroadcast, terminalLayout, terminalTabs]);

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
  }, []);

  const resetSplitRatio = useCallback((path: SplitPath) => {
    setTerminalLayout((current) => updateLayoutRatio(current, path, 50));
  }, []);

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
          setSessionListError({ message: `Saved sessions could not be loaded: ${String(error)}`, canRestore: false });
        }
      });
  }, []);

  const refreshSettings = useCallback(() => {
    if (!IS_TAURI) return;
    void invoke<AppSettings>("settings_get")
      .then(setSettings)
      .catch((error) => setConnectionError(`Settings could not be loaded: ${String(error)}`));
  }, []);

  const refreshPortableVaultStatus = useCallback(() => {
    if (!IS_TAURI) return;
    void invoke<PortableVaultStatus>("portable_vault_status")
      .then(setPortableVaultStatus)
      .catch((error) => setConnectionError(`Portable vault status could not be loaded: ${String(error)}`));
  }, []);

  const refreshSnippets = useCallback(() => {
    if (!IS_TAURI) return;
    void invoke<SnippetRecord[]>("snippet_list")
      .then(setSnippets)
      .catch((error) => setConnectionError(`Snippets could not be loaded: ${String(error)}`));
  }, []);

  const refreshMacros = useCallback(() => {
    if (!IS_TAURI) return;
    void invoke<MacroRecord[]>("macro_list")
      .then((records) => setMacros(records.map(normalizeMacroRecord)))
      .catch((error) => setConnectionError(`Macros could not be loaded: ${String(error)}`));
  }, []);

  const refreshAudit = useCallback(() => {
    if (!IS_TAURI) return;
    void invoke<AuditEvent[]>("audit_list")
      .then(setAuditEvents)
      .catch((error) => setConnectionError(`Audit history could not be loaded: ${String(error)}`));
  }, []);

  const clearAudit = useCallback(async () => {
    if (!IS_TAURI || !await confirmAction("Clear the local audit history? Terminal commands and secrets are not stored there.")) return;
    try {
      await invoke("audit_clear");
      setAuditEvents([]);
      setSessionNotice("Local audit history cleared.");
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Audit history could not be cleared: ${String(error)}`);
    }
  }, []);

  const saveSnippet = useCallback(async (snippet: SnippetRecord) => {
    try {
      const saved = IS_TAURI ? await invoke<SnippetRecord>("snippet_save", { snippet }) : snippet;
      setSnippets((current) => current.some((item) => item.id === saved.id) ? current.map((item) => item.id === saved.id ? saved : item) : [...current, saved]);
      setSessionNotice(`Saved snippet “${saved.title}”. It is never executed automatically.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Snippet could not be saved: ${String(error)}`);
    }
  }, []);

  const deleteSnippet = useCallback(async (snippet: SnippetRecord) => {
    if (!await confirmAction(`Delete snippet “${snippet.title}”?`)) return;
    try {
      if (IS_TAURI) await invoke<boolean>("snippet_delete", { snippetId: snippet.id });
      setSnippets((current) => current.filter((item) => item.id !== snippet.id));
      setSessionNotice(`Deleted snippet “${snippet.title}”.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Snippet could not be deleted: ${String(error)}`);
    }
  }, []);

  const copySnippet = useCallback(async (command: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(command);
        setSessionNotice("Rendered snippet copied. Review it, then paste manually; MobaRust does not auto-send it.");
      } else {
        setSessionNotice(null);
        await promptText("Copy this rendered snippet and paste it manually", command, { multiline: true, readOnly: true });
      }
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Snippet could not be copied: ${String(error)}`);
    }
  }, []);

  const saveMacro = useCallback(async (record: MacroRecord) => {
    try {
      const saved = normalizeMacroRecord(IS_TAURI ? await invoke<MacroRecord>("macro_save", { record }) : record);
      setMacros((current) => current.some((item) => item.id === saved.id) ? current.map((item) => item.id === saved.id ? saved : item) : [...current, saved]);
      setSessionNotice(`Saved macro “${saved.title}”. ${saved.approval === "eachAction" ? "Each action requires approval." : "It requires an explicit run confirmation."}`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Macro could not be saved: ${String(error)}`);
    }
  }, []);

  const deleteMacro = useCallback(async (record: MacroRecord) => {
    if (!await confirmAction(`Delete macro “${record.title}”?`)) return;
    try {
      if (IS_TAURI) await invoke<boolean>("macro_delete", { macroId: record.id });
      setMacros((current) => current.filter((item) => item.id !== record.id));
      setSessionNotice(`Deleted macro “${record.title}”.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Macro could not be deleted: ${String(error)}`);
    }
  }, []);

  const offerRestart = useCallback(async (language: string) => {
    const approved = await confirmAction(
      `MobaRust has to start again to show ${language}.\n\nOpen connections close, and running commands and transfers stop. Tabs of saved sessions and plain terminals open again.`,
      "Restart MobaRust?", "Restart now", false, "Not now",
    );
    if (!approved) {
      setSessionNotice(`Settings saved. ${language} shows after MobaRust starts again.`);
      return;
    }
    keepTabsForRestart(restorableTabs(terminalTabsRef.current));
    try {
      if (IS_TAURI) await invoke("app_restart");
      else window.location.reload();
    } catch (error) {
      forgetTabsForRestart();
      setConnectionError(`MobaRust could not restart: ${String(error)}`);
    }
  }, []);

  const saveSettings = useCallback(async (next: AppSettings, appearance: TerminalPreferences, language: Language, checkUpdates: boolean) => {
    setSettingsError(null);
    const before = settingsRef.current.ssh;
    try {
      const saved = IS_TAURI ? await invoke<AppSettings>("settings_save", { settings: next }) : next;
      setSettings(saved);
      setSettingsOpen(false);
      updateTerminalAppearance(appearance);
      writeUiPref(LANGUAGE_PREF, language);
      writeUiPref(UPDATE_CHECK_PREF, checkUpdates ? "on" : "off");
      const onlyNew = JSON.stringify(before) !== JSON.stringify(saved.ssh) && terminalTabsRef.current.some((terminal) => terminal.remoteProtocol === "ssh");
      setSessionNotice(onlyNew ? "Settings saved. Open SSH tabs use the new SSH settings after you reconnect them." : "Settings saved.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Settings could not be saved: ${String(error)}`);
      return;
    }
    if (language !== shownLanguage()) await offerRestart(LANGUAGES[language]);
  }, [offerRestart, updateTerminalAppearance]);

  const toggleCopyOnSelect = async () => {
    const terminal = { ...settingsRef.current.terminal, copyOnSelect: !settingsRef.current.terminal.copyOnSelect };
    const next = { ...settingsRef.current, terminal };
    try {
      const saved = IS_TAURI ? await invoke<AppSettings>("settings_save", { settings: next }) : next;
      settingsRef.current = saved;
      setSettings(saved);
      setSessionNotice(terminal.copyOnSelect ? "Selecting text now copies it." : "Selecting text no longer copies it.");
    } catch (error) {
      setConnectionError(`The setting could not be saved: ${String(error)}`);
    }
  };

  const toggleRightClickPaste = () => {
    const rightClickPaste = !terminalAppearance.rightClickPaste;
    updateTerminalAppearance({ ...terminalAppearance, rightClickPaste });
    setSessionNotice(rightClickPaste ? "Right-click now pastes. Hold Ctrl and right-click for this menu." : "Right-click opens this menu again.");
  };

  const toggleTheme = async () => {
    if (themeSaving) return;
    const next = { ...settingsRef.current, general: { ...settingsRef.current.general, theme: colorTheme === "dark" ? "light" as const : "dark" as const } };
    setThemeSaving(true);
    try {
      const saved = IS_TAURI ? await invoke<AppSettings>("settings_save", { settings: next }) : next;
      settingsRef.current = saved;
      setSettings(saved);
    } catch (error) {
      setConnectionError(`Theme could not be saved: ${String(error)}`);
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
      void invoke<AppSettings>("settings_save", { settings: settingsRef.current })
        .then((saved) => {
          settingsRef.current = saved;
          setSettings(saved);
        })
        .catch((error) => setConnectionError(`Terminal zoom could not be saved: ${String(error)}`));
    }, 250);
    setSessionNotice(`Terminal font size: ${fontSize}px.`);
  }, []);

  useEffect(() => () => {
    if (zoomPersistTimerRef.current !== null) window.clearTimeout(zoomPersistTimerRef.current);
  }, []);

  const resetSettings = useCallback(async () => {
    if (!await confirmAction("Reset MobaRust settings to their safe defaults?")) return;
    setSettingsError(null);
    try {
      const reset = IS_TAURI ? await invoke<AppSettings>("settings_reset") : defaultSettings;
      setSettings(reset);
      updateTerminalAppearance({ ...terminalAppearanceFromPrefs(null, null), rightClickPaste: false, highlight: highlightSettingsFromPrefs(null, null) });
      setSettingsOpen(false);
      setSessionNotice("Settings reset to defaults.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Settings could not be reset: ${String(error)}`);
    }
  }, [updateTerminalAppearance]);

  const exportSettings = useCallback(async () => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const json = await invoke<string>("settings_export");
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        setSessionNotice("Secret-free settings copied. Credentials and session definitions are not included.");
      } else {
        setSessionNotice(null);
        await promptText("Copy this secret-free MobaRust settings export", json, { multiline: true, readOnly: true });
      }
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Settings export failed: ${String(error)}`);
    }
  }, []);

  const exportDiagnostics = useCallback(async () => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const report = await invoke<string>("diagnostic_export");
      downloadDiagnosticReport(report);
      setSessionNotice("Sanitized diagnostics downloaded. No sessions, hosts, commands, logs, paths, or credentials were included.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Diagnostic export failed: ${String(error)}`);
    }
  }, []);

  const importSettings = useCallback(async () => {
    if (!IS_TAURI) return;
    const json = await promptText("Paste a secret-free MobaRust settings export JSON", "", { multiline: true });
    if (!json?.trim()) return;
    setSettingsError(null);
    try {
      const imported = await invoke<AppSettings>("settings_import", { payload: { json } });
      setSettings(imported);
      setSettingsOpen(false);
      setSessionNotice("Settings imported after validation. Credentials and session definitions were untouched.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Settings import failed: ${String(error)}`);
    }
  }, []);

  const createPortableVault = useCallback(async (passphrase: string) => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const status = await invoke<PortableVaultStatus>("portable_vault_create", { payload: { passphrase } });
      setPortableVaultStatus(status);
      setSessionNotice("Created and unlocked the encrypted portable vault. Lock it before leaving the computer unattended.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Portable vault could not be created: ${String(error)}`);
    }
  }, []);

  const unlockPortableVault = useCallback(async (passphrase: string) => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const status = await invoke<PortableVaultStatus>("portable_vault_unlock", { payload: { passphrase } });
      setPortableVaultStatus(status);
      setSessionNotice("Portable vault unlocked in native memory. The passphrase was not returned to the interface.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Portable vault could not be unlocked: ${String(error)}`);
    }
  }, []);

  const lockPortableVault = useCallback(async () => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const status = await invoke<PortableVaultStatus>("portable_vault_lock");
      setPortableVaultStatus(status);
      setSessionNotice("Portable vault locked and its native key material was released.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Portable vault could not be locked: ${String(error)}`);
    }
  }, []);

  const saveCredential = useCallback(async (credentialId: string, secret: string) => {
    if (!IS_TAURI) {
      setConnectionError("Credential vault operations require the desktop runtime.");
      return;
    }
    try {
      const savedId = await invoke<string>("vault_put", {
        payload: { credentialId: credentialId.trim(), secret },
      });
      setCredentialsOpen(false);
      setSessionNotice(`Saved credential reference “${savedId}”. The secret remains in the native vault.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Credential could not be saved: ${String(error)}`);
    }
  }, []);

  const deleteCredential = useCallback(async (credentialId: string) => {
    if (!IS_TAURI) {
      setConnectionError("Credential vault operations require the desktop runtime.");
      return;
    }
    try {
      const deletedId = await invoke<string>("vault_delete", {
        payload: { credentialId: credentialId.trim() },
      });
      setCredentialsOpen(false);
      setSessionNotice(`Deleted credential reference “${deletedId}”.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Credential could not be deleted: ${String(error)}`);
    }
  }, []);

  const savePortableCredential = useCallback(async (credentialId: string, secret: string) => {
    if (!IS_TAURI) {
      setConnectionError("Credential vault operations require the desktop runtime.");
      return;
    }
    try {
      const savedId = await invoke<string>("portable_vault_put", {
        payload: { credentialId: credentialId.trim(), secret },
      });
      setCredentialsOpen(false);
      setSessionNotice(`Saved credential reference “${savedId}” in the encrypted portable vault.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Portable credential could not be saved: ${String(error)}`);
    }
  }, []);

  const deletePortableCredential = useCallback(async (credentialId: string) => {
    if (!IS_TAURI) {
      setConnectionError("Credential vault operations require the desktop runtime.");
      return;
    }
    try {
      const deletedId = await invoke<string>("portable_vault_delete", {
        payload: { credentialId: credentialId.trim() },
      });
      setCredentialsOpen(false);
      setSessionNotice(`Deleted credential reference “${deletedId}” from the encrypted portable vault.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Portable credential could not be deleted: ${String(error)}`);
    }
  }, []);

  // Resolves to null on success, or a failure used by direct and group opening.
  // shareFrom: native terminal id of an open SSH tab whose authenticated connection carries the new shell.
  // Like MobaXterm: after a typed password worked, offer to remember it. The
  // secret goes to the native vault; the session file only keeps a reference.
  const offerRememberPassword = useCallback(async (savedId: string, secret: string, who: string) => {
    if (!await confirmAction(`Remember the password for ${who}?\nIt is stored in the native vault, never in the session file.`, "Remember password?", "Remember", true)) return;
    const credentialId = `session-${savedId}`;
    try {
      await invoke("vault_put", { payload: { credentialId, secret } });
      await invoke("session_use_saved_password", { id: savedId, credentialRef: credentialId });
      refreshSavedSessions();
      setSessionNotice(`Password for ${who} saved. It will be used automatically next time.`);
    } catch (error) {
      setConnectionError(`The password could not be remembered: ${String(error)}`);
    }
  }, [refreshSavedSessions]);

  const [connectingTabs, setConnectingTabs] = useState<{ id: number; label: string }[]>([]);
  const connectingCounterRef = useRef(0);
  const connectSsh = useCallback(async (request: SshConnectRequest, offerSave = true, label?: string, origin?: TerminalOrigin, shareFrom?: string): Promise<SshConnectFailure | null> => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) {
      setConnectionError("SSH connections require the desktop runtime.");
      return { message: "SSH connections require the desktop runtime." };
    }
    try {
      request = structuredClone(request);
      const reopenRequest = structuredClone(request);
      const sshSettings = { ...settingsRef.current.ssh };
      const macroAtApproval = macroRunRef.current;
      const stillAllowed = () => !macroAtApproval || (!macroCancelRef.current && macroRunRef.current === macroAtApproval);
      if (!startupPreapproved(origin?.savedId, request.startupCommand) && !await confirmSessionStartup(request.startupCommand, `SSH ${request.username}@${request.host}:${request.port}`, stillAllowed)) return { message: "Startup command was not approved." };
      if (!stillAllowed()) return { message: "Startup command was not approved." };
      // An imported profile can name any program, so a saved one asks the first time.
      const program = shareFrom ? undefined : proxyProgram(request);
      if (program && origin?.savedId && !startupPreapproved(proxyApproval(origin.savedId), program)) {
        if (!await confirmSessionStartup(program, "", stillAllowed, `Run this program on your computer to connect to ${request.host}?`, "Review proxy command")) return { message: "The proxy command was not approved." };
        preapproveStartup(proxyApproval(origin.savedId), program);
      }
      const overMosh = Boolean(request.ssh?.mosh) && !shareFrom;
      const authEvents = new Channel<SshAuthEvent>();
      // Installed before IPC; this channel also owns this session's reconnect
      // prompts. A closed request cannot deliver answers to another attempt.
      let typedSecret: string | null = null;
      authEvents.onmessage = createSshAuthHandler(setConnectionError, (secret) => { typedSecret = secret; });
      const connectRequest = {
        ...request,
        reconnectAttempts: sshSettings.reconnectEnabled ? sshSettings.reconnectAttempts : 0,
        connectTimeoutMs: sshSettings.connectTimeoutMs,
      };
      const connectingId = ++connectingCounterRef.current;
      setConnectingTabs((current) => [...current, { id: connectingId, label: label ?? `${connectRequest.username}@${connectRequest.host}` }]);
      const response = await (shareFrom
        ? invoke<SshConnectResponse>("ssh_open_shared", { authEvents, sourceTerminalId: shareFrom, request: connectRequest })
        : invoke<SshConnectResponse>(overMosh ? "mosh_connect" : "ssh_connect", { authEvents, request: connectRequest })
      ).finally(() => setConnectingTabs((current) => current.filter((tab) => tab.id !== connectingId)));
      recordAudit("sessionOpened", "SSH");
      const terminalLabel = label ?? `${request.username}@${response.host}`;
      const terminal = createWorkspaceTerminal({
        label: terminalLabel,
        remoteSessionId: response.terminalId,
        remoteProtocol: overMosh ? "mosh" : "ssh",
        remoteHost: response.host,
        reopen: { kind: "ssh", request: reopenRequest, label: terminalLabel, origin: origin && { ...origin, pinned: undefined } },
        hue: origin?.hue,
        savedId: origin?.savedId,
      });
      setTerminalTabs((current) => [...current, terminal]);
      showTerminalTab(terminal.id);
      setQuickConnectOpen(false); setQuickConnectType("ssh");
      if (typedSecret && origin?.savedId && request.auth.method === "keyboardInteractivePrompt") {
        const secret: string = typedSecret;
        typedSecret = null;
        await offerRememberPassword(origin.savedId, secret, `${request.username}@${response.host}`);
        requestTerminalFocus(terminal.id);
      }
      if (offerSave) {
        const suggestedName = `${request.username}@${response.host}`;
        const name = await promptText("Save this SSH session as", suggestedName);
        requestTerminalFocus(terminal.id);
        if (name?.trim()) {
          try {
            await invoke("session_save_ssh", { payload: { name: name.trim(), request } });
            refreshSavedSessions();
          } catch (error) {
            setConnectionError(`Connected, but the session could not be saved: ${String(error)}`);
          }
        }
      }
      return null;
    } catch (error) {
      recordAudit("connectionFailed", "SSH");
      const failure = error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error as SshConnectFailure
        : { message: String(error) };
      setConnectionError(failure.message);
      const kind = classifyConnectFailure(failure.message);
      const key = failure.observedHostKey;
      // A first-seen key is reviewed by the caller; only report a key that contradicts saved trust.
      const reviewFollows = kind === "hostKey" && key && !keyMismatchesTrustedHop(request, key);
      if (!isUserCancellation(failure.message) && !reviewFollows) {
        connectFailureCounterRef.current += 1;
        const failedAttempts = failedAttemptsRef.current;
        const reopenFor = structuredClone(request);
        const info: ConnectFailureInfo = {
          id: `failure-${connectFailureCounterRef.current}`,
          kind,
          host: request.host,
          port: request.port,
          username: request.username,
          profile: label,
          savedId: origin?.savedId,
          message: failure.message,
          observedFingerprint: key?.fingerprint,
          expectedFingerprint: key ? expectedFingerprintFor(request, key) : undefined,
        };
        failedAttempts.set(info.id, { request: reopenFor, label, origin });
        setConnectFailures((current) => [...current, info]);
      }
      return failure;
    }
  }, [offerRememberPassword, recordAudit, refreshSavedSessions, requestTerminalFocus, showTerminalTab]);

  // Every hop may present a new key, so review them one at a time.
  const connectNewSsh = useCallback(async (request: SshConnectRequest) => {
    for (;;) {
      const key = (await connectSsh(request))?.observedHostKey;
      if (!key || !await confirmAction(hostKeyQuestion([key]), "Trust this server?", "Trust and connect")) return;
      const pinned = pinObservedHostKey(request, key);
      if (!pinned) return;
      request = pinned;
    }
  }, [connectSsh]);

  const connectTelnet = useCallback(async (request: TelnetConnectRequest, offerSave = true, profileId?: string) => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) {
      setConnectionError("Telnet connections require the desktop runtime.");
      return;
    }
    try {
      const response = await invoke<TelnetConnectResponse>("telnet_connect", { request });
      recordAudit("sessionOpened", "TELNET");
      const terminal = createWorkspaceTerminal({
        label: `Telnet · ${response.host}`,
        remoteSessionId: response.terminalId,
        remoteProtocol: "telnet",
        remoteHost: response.host,
        profileId,
      });
      setTerminalTabs((current) => [...current, terminal]);
      showTerminalTab(terminal.id);
      setQuickConnectOpen(false); setQuickConnectType("ssh");
      setSessionNotice("Connected over Telnet. This connection is unencrypted.");
      if (offerSave) {
        const suggestedName = `Telnet · ${response.host}`;
        const name = await promptText("Save this Telnet session as", suggestedName);
        if (name?.trim()) {
          try {
            await invoke("session_save_telnet", { payload: { name: name.trim(), request } });
            refreshSavedSessions();
          } catch (error) {
            setConnectionError(`Connected, but the Telnet session could not be saved: ${String(error)}`);
          }
        }
      }
    } catch (error) {
      recordAudit("connectionFailed", "TELNET");
      setConnectionError(String(error));
    }
  }, [recordAudit, refreshSavedSessions, showTerminalTab]);

  const connectFtp = useCallback(async (wanted: FtpConnectRequest, saved?: { label: string; session?: SavedSession; savedId?: string; pinned?: boolean }) => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) {
      setConnectionError("FTP connections require the desktop runtime.");
      return;
    }
    let secret: string | null = null;
    try {
      const { terminalId, host, request } = await openFtp(wanted, setConnectionError, (typed) => { secret = typed; });
      recordAudit("sessionOpened", "FTP");
      const label = saved?.label ?? `FTP · ${host}`;
      const savedId = saved?.session?.id ?? saved?.savedId;
      const terminal = createWorkspaceTerminal({
        label,
        remoteSessionId: terminalId,
        remoteProtocol: "ftp",
        remoteHost: host,
        savedId,
        reopen: { kind: "ftp", request, label, savedId },
      });
      setTerminalTabs((current) => [...current, terminal]);
      showTerminalTab(terminal.id);
      if (saved?.pinned) pinTab(terminal.id);
      setActiveView("terminal");
      setQuickConnectOpen(false); setQuickConnectType("ssh");
      if (request.security === "none") setSessionNotice("Connected over FTP. This connection is not encrypted.");
      if (saved?.session) {
        const updated = withCertificate(saved.session, request.trustedCertificate);
        if (updated) {
          await invoke<SavedSession>("session_save", { session: updated, original: saved.session });
          refreshSavedSessions();
        }
        if (secret) await offerRememberPassword(saved.session.id, secret, `${request.username}@${host}`);
      } else if (!saved) {
        const name = await promptText("Save this FTP session as", label);
        if (!name?.trim()) return;
        const stored = await invoke<SavedSession>("session_save_ftp", { payload: { name: name.trim(), request } });
        refreshSavedSessions();
        if (secret) await offerRememberPassword(stored.id, secret, `${request.username}@${host}`);
      }
    } catch (error) {
      const message = error && typeof error === "object" && "message" in error ? String(error.message) : String(error);
      recordAudit("connectionFailed", "FTP");
      setConnectionError(message);
    } finally {
      secret = null;
    }
  }, [offerRememberPassword, pinTab, recordAudit, refreshSavedSessions, showTerminalTab]);

  const connectSerial = useCallback(async (request: SerialConnectRequest, offerSave = true, profileId?: string) => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) {
      setConnectionError("Serial connections require the desktop runtime.");
      return;
    }
    try {
      const response = await invoke<SerialConnectResponse>("serial_connect", { request });
      recordAudit("sessionOpened", "SERIAL");
      const terminal = createWorkspaceTerminal({
        label: `Serial · ${response.device}`,
        remoteSessionId: response.terminalId,
        remoteProtocol: "serial",
        remoteHost: response.device,
        profileId,
      });
      setTerminalTabs((current) => [...current, terminal]);
      showTerminalTab(terminal.id);
      setQuickConnectOpen(false); setQuickConnectType("ssh");
      setSessionNotice(`Connected to ${response.device}. Serial traffic is not encrypted by MobaRust.`);
      if (offerSave) {
        const suggestedName = `${response.device} · ${request.baudRate}`;
        const name = await promptText("Save this serial profile as", suggestedName);
        if (name?.trim()) {
          try {
            await invoke("session_save_serial", { payload: { name: name.trim(), request } });
            refreshSavedSessions();
          } catch (error) {
            setConnectionError(`Connected, but the serial profile could not be saved: ${String(error)}`);
          }
        }
      }
    } catch (error) {
      recordAudit("connectionFailed", "SERIAL");
      setConnectionError(String(error));
    }
  }, [recordAudit, refreshSavedSessions, showTerminalTab]);

  const connectRemoteDesktop = useCallback(async (request: RemoteDesktopConnectRequest, offerSave = true, profileId?: string, name?: string) => {
    if (request.protocol === "vnc" && request.allowInsecureVnc && !await confirmAction("VNC over TCP is unencrypted. Continue only if this target is trusted or protected by an external tunnel?")) {
      return;
    }
    setConnectionError(null);
    setSessionNotice(null);
    recordAudit("sessionOpened", request.protocol.toUpperCase());
    const terminal = createWorkspaceTerminal({
      label: name ?? `${request.protocol.toUpperCase()} · ${request.host}`,
      remoteProtocol: request.protocol,
      remoteHost: request.host,
      profileId,
      remoteDesktopRequest: request,
    });
    setTerminalTabs((current) => [...current, terminal]);
    showTerminalTab(terminal.id);
    setQuickConnectOpen(false); setQuickConnectType("ssh");
    setSessionNotice(`${request.protocol.toUpperCase()} session queued. The native helper will report its actual connection state.`);
    if (offerSave && IS_TAURI) {
      const suggestedName = `${request.username ? `${request.username}@` : ""}${request.host}`;
      const name = await promptText(`Save this ${request.protocol.toUpperCase()} session as`, suggestedName);
      if (name?.trim()) {
        void invoke("session_save_remote_desktop", { payload: { name: name.trim(), request } })
          .then(() => {
            refreshSavedSessions();
            setSessionNotice(`Queued ${request.protocol.toUpperCase()} session and saved ${name.trim()}.`);
          })
          .catch((error) => setConnectionError(`Queued, but the session could not be saved: ${String(error)}`));
      }
    }
  }, [recordAudit, refreshSavedSessions, showTerminalTab]);

  const importOpenSshConfig = useCallback(async () => {
    if (!IS_TAURI) return;
    const requestedPath = await promptText("OpenSSH config path (explicit path only; never read automatically)", "");
    if (requestedPath === null || !requestedPath.trim()) return;
    try {
      const report = await invoke<OpenSshImportReport>("session_import_openssh", {
        payload: { path: requestedPath },
      });
      refreshSavedSessions();
      const warnings = [
        report.skippedHosts.length > 0 ? `${report.skippedHosts.length} skipped` : "",
        report.unsupportedDirectives.length > 0 ? `${report.unsupportedDirectives.length} unsupported directive${report.unsupportedDirectives.length === 1 ? "" : "s"}` : "",
      ].filter(Boolean);
      const message = `Imported ${report.imported.length} OpenSSH profile${report.imported.length === 1 ? "" : "s"}${warnings.length > 0 ? ` · ${warnings.join(" · ")}` : ""}.`;
      const total = report.skippedHosts.length + report.unsupportedDirectives.length;
      const details = [
        ...report.skippedHosts.slice(0, 20).map((host) => `Skipped: ${host}`),
        ...report.unsupportedDirectives.slice(0, Math.max(0, 20 - report.skippedHosts.length)).map((directive) => `Unsupported directive: ${directive}`),
      ];
      setSessionNotice(total > 0 ? { message, details, total } : message);
      setConnectionError(null);
    } catch (error) {
      setSessionNotice(null);
      setConnectionError(String(error));
    }
  }, [refreshSavedSessions]);

  const [exportOpen, setExportOpen] = useState(false);
  const exportSessions = useCallback(() => { if (IS_TAURI) setExportOpen(true); }, []);
  const runExport = useCallback(async (choice: ExportChoice) => {
    setExportOpen(false);
    try {
      const raw = await invoke<string>("session_export");
      const json = choice.usernames ? raw : stripUsernames(raw);
      if (choice.destination === "file") {
        if (await invoke<boolean>("local_export_text", { suggestedName: "mobarust-sessions.json", text: json })) setSessionNotice("Sessions exported to a file. It contains no passwords or private keys.");
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        setSessionNotice("Session definitions copied to the clipboard; credential material is not included.");
      } else {
        await promptText("Copy this secret-free MobaRust session export", json, { multiline: true, readOnly: true });
      }
    } catch (error) {
      setConnectionError(`Session export failed: ${String(error)}`);
    }
  }, []);

  const importSessions = useCallback(async (source: "file" | "paste" = "file") => {
    if (!IS_TAURI) return;
    let json: string | null | undefined;
    if (source === "file") {
      try {
        json = await invoke<string | null>("local_import_text");
      } catch (error) {
        setConnectionError(`Session import failed: ${String(error)}`);
        return;
      }
    } else {
      json = await promptText("Paste a secret-free MobaRust session export JSON. Existing session IDs stay unchanged.", "", { multiline: true });
    }
    if (!json?.trim()) return;
    try {
      const report = await invoke<SessionImportReport>("session_import", { payload: { json } });
      refreshSavedSessions();
      const message = `Imported ${report.importedCount} session${report.importedCount === 1 ? "" : "s"}${report.skipped.length > 0 ? ` · ${report.skipped.length} skipped` : ""}${report.adjusted.length > 0 ? ` · ${report.adjusted.length} changed for safety` : ""}.`;
      const details = [...report.skipped, ...report.adjusted];
      setSessionNotice(details.length > 0 ? { message, details: details.slice(0, 20), total: details.length } : message);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Session import failed: ${String(error)}`);
    }
  }, [refreshSavedSessions]);

  const restoreSessions = useCallback(async () => {
    const json = await promptText("Paste a saved MobaRust session export. Restoring it will keep a copy of the damaged session file.", "", { multiline: true });
    if (!json?.trim()) return;
    try {
      const backup = await invoke<string>("session_restore", { payload: { json } });
      refreshSavedSessions();
      setSessionNotice(`Sessions restored. The original file was saved at ${backup}.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Session recovery failed: ${String(error)}`);
    }
  }, [refreshSavedSessions]);

  const toggleFavorite = useCallback(async (session: SessionListItem) => {
    if (!IS_TAURI || !session.id) return;
    try {
      await invoke("session_set_favorite", { sessionId: session.id, favorite: !session.favorite });
      refreshSavedSessions();
    } catch (error) {
      setConnectionError(`Favorite update failed: ${String(error)}`);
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
    const wsl = wslDetails(session);
    const startupCommand = session.startup_command?.trim();
    const macroAtApproval = macroRunRef.current;
    const stillAllowed = () => !macroAtApproval || (!macroCancelRef.current && macroRunRef.current === macroAtApproval);
    if (!startupPreapproved(session.id, startupCommand) && !await confirmSessionStartup(startupCommand, wsl ? `${wsl.distribution} (WSL) as ${wsl.username || "its default user"}` : "the new local shell", stillAllowed)) return;
    if (!stillAllowed()) return;
    let environment = session.environment;
    const kube = kubeDetails(session);
    if (kube) {
      try {
        const prepared = await invoke<{ environment: Array<[string, string]> }>("kube_open", kube);
        environment = [...prepared.environment, ...otherVariables(session.environment)];
      } catch (error) {
        setConnectionError(String(error));
        return;
      }
    }
    recordAudit("sessionOpened", "LOCAL", session.id);
    touchSavedSession(session.id);
    if (wsl) {
      startNewTerminal({
        type: "wsl",
        distribution: wsl.distribution,
        username: wsl.username || undefined,
        cwd: session.startup_directory?.trim() || "~",
        startupCommand: startupCommand || undefined,
      }, session.name, session.id);
      return;
    }
    startNewTerminal({
      type: "default",
      cwd: session.startup_directory?.trim() ? session.startup_directory : undefined,
      environment: environment?.length ? environment : undefined,
      startupCommand: startupCommand || undefined,
    }, session.name, session.id);
  }, [recordAudit, startNewTerminal, touchSavedSession]);

  const [kubeDialog, setKubeDialog] = useState<"new" | SavedSession | null>(null);
  const [wslDialog, setWslDialog] = useState<"new" | SavedSession | null>(null);
  /** Opens the new-session window on one type; the row of icons moves between them. */
  const openNewSession = (type: NewSessionType) => {
    const inQuickConnect = type !== "kubernetes" && type !== "wsl";
    setConnectionError(null);
    setQuickConnectType(inQuickConnect ? type : "ssh");
    setQuickConnectOpen(inQuickConnect);
    setKubeDialog(type === "kubernetes" ? "new" : null);
    setWslDialog(type === "wsl" ? "new" : null);
    if (!inQuickConnect) setQuickConnectHost("");
  };
  const editSavedSession = useCallback((session: SavedSession) => {
    if (kubeDetails(session)) setKubeDialog(session);
    else if (wslDetails(session)) setWslDialog(session);
    else setEditingSession(session);
  }, []);
  const saveKubeSessions = async (drafts: KubeDraft[], open: boolean) => {
    const original = kubeDialog === "new" ? null : kubeDialog;
    const saved: SavedSession[] = [];
    for (const draft of drafts) {
      const base = original ?? newLocalSession();
      const session = { ...base, name: draft.name, folder: draft.folder || null, environment: kubeEnvironment(draft, original?.environment) };
      saved.push(await invoke<SavedSession>("session_save", original ? { session, original } : { session }));
    }
    setKubeDialog(null);
    refreshSavedSessions();
    if (open && saved[0]) void openSavedLocalSession(saved[0]);
    else setSessionNotice(saved.length === 1 ? `Saved ${saved[0].name}.` : `Added ${saved.length} Kubernetes sessions.`);
  };

  const saveWslSession = async (draft: WslDraft, open: boolean) => {
    const original = wslDialog === "new" ? null : wslDialog;
    const session = {
      ...(original ?? newLocalSession()), name: draft.name, folder: draft.folder || null,
      startup_directory: draft.startDirectory || null, environment: wslEnvironment(draft),
    };
    const saved = await invoke<SavedSession>("session_save", original ? { session, original } : { session });
    setWslDialog(null);
    refreshSavedSessions();
    if (open) void openSavedLocalSession(saved);
    else setSessionNotice(`Saved ${saved.name}.`);
  };

  const saveEditedSession = useCallback(async (original: SavedSession, session: SavedSession, accent: SessionAccent, runWithoutAsking: boolean) => {
    await invoke<SavedSession>("session_save", { session, original });
    updateSessionAccent(session.id, accent);
    preapproveStartup(session.id, runWithoutAsking ? session.startup_command : null);
    const program = proxyProgram({ ssh: session.options?.ssh });
    // Whoever typed a new command here wants it to run.
    if (program !== proxyProgram({ ssh: original.options?.ssh })) preapproveStartup(proxyApproval(session.id), program);
    setEditingSession(null);
    refreshSavedSessions();
    setSessionNotice(`Saved ${session.name}.`);
  }, [refreshSavedSessions, updateSessionAccent]);

  const duplicateSavedSession = useCallback(async (session: SavedSession): Promise<string | null> => {
    const name = await promptText("Name for the copied saved profile", `${session.name} (copy)`);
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
    setSessionNotice(updated ? `Updated ${updated} saved profile${updated === 1 ? "" : "s"}.` : "The selected profiles already use those settings.");
    setConnectionError(null);
  }, [closeBatchEditor, refreshSavedSessions]);

  const applyFolderEdit = useCallback(async (path: string, result: FolderEditResult) => {
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const target = parent ? `${parent}/${result.name}` : result.name;
    const renaming = target !== path;
    if (renaming) {
      const byFolder = new Map<string, string[]>();
      for (const session of savedSessions) {
        const folder = normalizeFolder(session.folder, "");
        if (!folder || renamedPath(folder, path, target) === null) continue;
        byFolder.set(folder, [...(byFolder.get(folder) ?? []), session.id]);
      }
      if (IS_TAURI) {
        for (const [folder, ids] of byFolder) {
          const next = renamedPath(folder, path, target) ?? folder;
          await invoke<number>("session_edit_many", { edit: { ids, folder: next } satisfies SessionBatchEdit });
        }
      }
      setCollapsedFolders((current) => new Set(renameList([...current], path, target)));
      updatePinnedGroups((current) => renameList(current, path, target));
    }
    setFolderStyles((current) => {
      const moved = renaming ? renameKeys(current, path, target) : { ...current };
      if (result.style.color || result.style.icon || result.style.image) moved[target] = result.style;
      else delete moved[target];
      return moved;
    });
    refreshSavedSessions();
    setEditingFolder(null);
    setSessionNotice(renaming ? `Renamed folder to ${target}.` : `Updated folder ${target}.`);
  }, [refreshSavedSessions, savedSessions, updatePinnedGroups]);

  const deleteSavedSession = useCallback(async (session: SavedSession) => {
    if (!IS_TAURI || !await confirmAction(`Delete saved session “${session.name}”?`)) return;
    try {
      await invoke<boolean>("session_delete", { sessionId: session.id });
      updateSessionAccent(session.id, "default");
      if (editingSession?.id === session.id) setEditingSession(null);
      refreshSavedSessions();
      setSessionNotice(`Deleted ${session.name}.`);
    } catch (error) {
      setConnectionError(`Session deletion failed: ${String(error)}`);
    }
  }, [editingSession?.id, refreshSavedSessions, updateSessionAccent]);

  const deleteSessionsBatch = useCallback(async (targets: SavedSession[], question: string, doneMessage: string) => {
    if (!IS_TAURI || targets.length === 0) return false;
    if (!await confirmAction(question, "Delete saved sessions?", "Delete")) return false;
    const failures: string[] = [];
    for (const session of targets) {
      try {
        await invoke<boolean>("session_delete", { sessionId: session.id });
        updateSessionAccent(session.id, "default");
      } catch (error) {
        failures.push(`${session.name}: ${String(error)}`);
      }
    }
    if (targets.some((session) => session.id === editingSession?.id)) setEditingSession(null);
    refreshSavedSessions();
    if (failures.length > 0) setConnectionError(`${failures.length} session${failures.length === 1 ? "" : "s"} could not be deleted. ${failures[0]}`);
    else setSessionNotice(doneMessage);
    return failures.length === 0;
  }, [editingSession?.id, refreshSavedSessions, updateSessionAccent]);

  const deleteFolder = useCallback(async (path: string) => {
    const targets = savedSessions.filter((session) => inFolder(normalizeFolder(session.folder, ""), path));
    const forgetFolder = () => {
      setFolderStyles((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !inFolder(key, path))));
      // Saved web pages may still keep the folder alive, and then its star too.
      if (!webBookmarks.some((item) => inFolder(normalizeFolder(item.folder, "Unfiled"), path))) updatePinnedGroups((current) => current.filter((item) => !inFolder(item, path)));
    };
    if (targets.length === 0) {
      forgetFolder();
      setSessionNotice(`Removed empty folder ${path}.`);
      return;
    }
    const deleted = await deleteSessionsBatch(targets, `Delete folder “${path}” and the ${targets.length} saved session${targets.length === 1 ? "" : "s"} in it? This cannot be undone.`, `Deleted folder ${path} (${targets.length} session${targets.length === 1 ? "" : "s"}).`);
    if (deleted) forgetFolder();
  }, [deleteSessionsBatch, savedSessions, updatePinnedGroups, webBookmarks]);

  const clearSavedSessions = useCallback(() => deleteSessionsBatch(savedSessions, `Delete all ${savedSessions.length} saved sessions? Export them first if you may need them again. This cannot be undone.`, "Cleared all saved sessions."), [deleteSessionsBatch, savedSessions]);

  const reviewSavedHostKeys = useCallback(async (reviews: Array<{ key: SshHostKeyInspection; sessions: SavedSession[] }>) => {
    const question = hostKeyQuestion(reviews.map(({ key, sessions }) => ({ ...key, sessions: sessions.map((session) => session.name) })));
    if (!await confirmAction(question, reviews.length === 1 ? "Trust this server?" : `Trust these ${reviews.length} servers?`, "Trust and connect")) return false;
    let pinned = false;
    for (const { key, sessions } of reviews) {
      for (const session of sessions) {
        try {
          await invoke<SavedSession>("session_pin_host_key", { ...key, sessionId: session.id });
          pinned = true;
        } catch (error) {
          setConnectionError(`Could not save the host key for ${key.host}:${key.port}. ${String(error)}`);
        }
      }
    }
    if (pinned) refreshSavedSessions();
    return pinned;
  }, [refreshSavedSessions]);

  const tunnels = useTunnels({ sessions: savedSessions, tabs: terminalTabs, connectTimeoutMs: settings.ssh.connectTimeoutMs, trustKeys: reviewSavedHostKeys, onError: setConnectionError, onWaiting: setSessionNotice });

  const saveTunnels = async (next: SavedTunnel[]) => {
    const saved = await invoke<AppSettings>("tunnels_save", { tunnels: next });
    settingsRef.current = saved;
    setSettings(saved);
  };

  const saveTunnel = async (tunnel: SavedTunnel) => {
    const known = settingsRef.current.tunnels ?? [];
    await saveTunnels(known.some(({ id }) => id === tunnel.id) ? known.map((other) => other.id === tunnel.id ? tunnel : other) : [...known, tunnel]);
  };

  const deleteTunnel = async (tunnel: SavedTunnel) => {
    if (!await confirmAction(`Delete the tunnel “${tunnel.forward.name || `port ${tunnel.forward.bind_port}`}”? It stops if it is open.`, "Delete tunnel", "Delete")) return;
    try {
      await saveTunnels((settingsRef.current.tunnels ?? []).filter(({ id }) => id !== tunnel.id));
      await tunnels.stopSaved(tunnel.id);
    } catch (error) {
      setConnectionError(`The tunnel could not be deleted: ${String(error)}`);
    }
  };

  const startForward = async (terminalId: string, forward: PortForward, keepIn?: SavedSession) => {
    await tunnels.startInTab(terminalId, forward);
    if (!keepIn) return;
    try {
      const { sessions } = await invoke<SessionListResponse>("session_list");
      const original = sessions.find(({ id }) => id === keepIn.id);
      if (!original) throw new Error("it was deleted");
      const ssh = original.options?.ssh;
      const forwards = [...(ssh?.forwards ?? []).filter((other) => forwardKey(other) !== forwardKey(forward)), { ...forward, auto: true }];
      await invoke<SavedSession>("session_save", { session: { ...original, options: { ...original.options, ssh: { ...ssh, forwards } } }, original });
      refreshSavedSessions();
    } catch (error) {
      setConnectionError(`The forward runs, but “${keepIn.name}” could not keep it: ${String(error)}`);
    }
  };

  const connectSavedSession = useCallback(async (session: SavedSession, reviewFirstKey = false, catalog = savedSessions) => {
    if (session.protocol === "LOCAL") {
      return openSavedLocalSession(session);
    }
    recordAudit("sessionOpened", session.protocol, session.id);
    touchSavedSession(session.id);
    if (session.protocol === "TELNET") {
      const profile = session.telnet_profile;
      if (!profile || session.port === 0) {
        setConnectionError("This Telnet profile has no saved terminal parameters.");
        return;
      }
      return connectTelnet({
        host: session.hostname,
        port: session.port,
        terminal: profile.terminal,
        encoding: profile.encoding,
        columns: profile.columns,
        rows: profile.rows,
      }, false, session.id);
    }
    if (session.protocol === "FTP") return connectFtp(ftpRequestFrom(session), { label: session.name, session });
    if (session.protocol === "SERIAL") {
      const profile = session.serial_profile;
      if (!profile) {
        setConnectionError("This serial profile has no saved device parameters.");
        return;
      }
      return connectSerial({
        device: profile.device,
        baudRate: profile.baud_rate,
        dataBits: profile.data_bits,
        stopBits: profile.stop_bits,
        parity: profile.parity,
        flowControl: profile.flow_control,
        lineEnding: profile.line_ending,
      }, false, session.id);
    }
    if (session.protocol === "RDP" || session.protocol === "VNC") {
      const profile = session.remote_desktop_profile;
      if (!profile || session.port === 0) {
        setConnectionError("This remote desktop profile has no saved display parameters.");
        return;
      }
      const protocol = session.protocol.toLowerCase() as DesktopProtocol;
      let credentialId = session.auth.kind === "password" ? session.auth.credentialRef : undefined;
      let username = session.username ?? "";
      if (protocol === "rdp" && (!session.username?.trim() || !credentialId?.trim())) {
        const missing = !session.username?.trim() && !credentialId?.trim() ? "username and password" : !session.username?.trim() ? "username" : "password";
        const answer = await askCredentials({ protocol: "RDP", target: `${session.hostname}:${session.port}`, profile: session.name, username: session.username ?? "", askPassword: !credentialId?.trim(), reason: `This session has no saved ${missing}. Enter ${missing === "username" ? "it" : "them"} to connect.` });
        if (!answer) return;
        try {
          if (answer.remember && answer.username !== session.username) {
            await invoke<number>("session_edit_many", { edit: { ids: [session.id], username: answer.username } satisfies SessionBatchEdit });
          }
          if (answer.password) {
            const ref = `session-${session.id}`;
            await invoke("vault_put", { payload: { credentialId: ref, secret: answer.password } });
            await invoke("session_use_saved_password", { id: session.id, credentialRef: ref });
            credentialId = ref;
          }
          refreshSavedSessions();
        } catch (error) {
          setConnectionError(`The sign-in details could not be saved: ${String(error)}`);
          return;
        }
        username = answer.username;
      }
      return connectRemoteDesktop({
        protocol,
        host: session.hostname,
        port: session.port,
        username,
        domain: profile.domain ?? undefined,
        gatewayEndpoint: profile.gateway?.endpoint ?? undefined,
        gatewayUsername: profile.gateway?.username ?? undefined,
        gatewayCredentialId: profile.gateway?.credential_ref ?? undefined,
        credentialId,
        width: profile.width,
        height: profile.height,
        colorDepth: profile.color_depth,
        audioEnabled: profile.audio_enabled,
        clipboardEnabled: profile.clipboard_enabled ?? false,
        vncQuality: profile.vnc_quality ?? "balanced",
        allowInsecureVnc: profile.allow_insecure_vnc ?? false,
        reconnectEnabled: profile.reconnect_enabled ?? true,
        reconnectAttempts: profile.reconnect_attempts ?? 3,
      }, false, session.id, session.name);
    }
    const origin = { hue: groupHue(session.folder), savedId: session.id };
    let current = session;
    for (;;) {
      const request = requestFromSavedSession(current, catalog);
      if (!request && !current.username?.trim()) {
        const answer = await askCredentials({ protocol: "SSH", target: `${current.hostname}:${current.port}`, profile: current.name, username: "", askPassword: false, reason: "This session has no username saved yet. Enter the one to sign in with." });
        if (!answer) return { message: "Connection cancelled: no username was entered." };
        if (answer.remember) {
          try {
            await invoke<number>("session_edit_many", { edit: { ids: [current.id], username: answer.username } satisfies SessionBatchEdit });
            refreshSavedSessions();
          } catch (error) {
            setConnectionError(`The username could not be saved: ${String(error)}`);
          }
        }
        current = { ...current, username: answer.username };
        continue;
      }
      if (!request) {
        const message = current.username?.trim() ? "This SSH profile has incomplete authentication or an unresolved, cyclic, or oversized jump chain (maximum 8 hosts)." : "This SSH profile has no username; edit it before connecting.";
        setConnectionError(message);
        return { message };
      }
      const result = await connectSsh(request, false, current.name, origin);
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
  }, [connectFtp, connectRemoteDesktop, connectSerial, askCredentials, connectSsh, connectTelnet, openSavedLocalSession, recordAudit, refreshSavedSessions, reviewSavedHostKeys, savedSessions, touchSavedSession]);

  const reopenSpec = useCallback((spec: ReopenSpec, pinned = false) => {
    if (spec.kind === "ssh") void connectSsh(spec.request, false, spec.label, pinned ? { ...spec.origin, pinned } : spec.origin);
    else if (spec.kind === "ftp") void connectFtp(spec.request, { label: spec.label, savedId: spec.savedId, pinned });
    else {
      const id = startNewTerminal(spec.target, spec.label, spec.savedId);
      if (pinned) pinTab(id);
    }
  }, [connectFtp, connectSsh, pinTab, startNewTerminal]);

  const openSharedShell = useCallback((workspaceId: string) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === workspaceId);
    if (!terminal?.remoteSessionId || terminal.remoteProtocol !== "ssh" || terminal.reopen?.kind !== "ssh") return;
    void connectSsh(terminal.reopen.request, false, terminal.reopen.label, terminal.reopen.origin, terminal.remoteSessionId);
  }, [connectSsh]);

  const duplicateTerminal = useCallback((workspaceId: string) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === workspaceId);
    if (!terminal) return;
    if (terminal.webUrl) { openWebTab(terminal.webUrl, terminal.label); return; }
    // A Mosh tab has no SSH connection that a second one could share.
    if (terminal.remoteSessionId && terminal.remoteProtocol === "ssh" && terminal.reopen?.kind === "ssh") {
      openSharedShell(workspaceId);
      return;
    }
    if (kubeconfigOfTab(terminal.localTarget.environment)) {
      // Opened anew: a copy of the environment would share context and namespace.
      const saved = savedSessions.find((session) => session.id === terminal.savedId);
      if (saved) void openSavedLocalSession(saved);
      else setConnectionError("This Kubernetes session is no longer saved, so its tab cannot be duplicated.");
      return;
    }
    const spec = terminal.reopen ?? (!terminal.remoteProtocol ? { kind: "local" as const, target: terminal.localTarget, label: terminal.label, savedId: terminal.savedId } : null);
    if (spec) reopenSpec(spec);
    else setConnectionError("This tab cannot be duplicated automatically; open its saved session instead.");
  }, [openSavedLocalSession, openSharedShell, openWebTab, reopenSpec, savedSessions]);

  const reopenClosedTerminal = useCallback(() => {
    const spec = closedTabs[closedTabs.length - 1];
    if (!spec) {
      setSessionNotice("No recently closed tabs to reopen.");
      return;
    }
    setClosedTabs((current) => current.slice(0, -1));
    reopenSpec(spec);
  }, [closedTabs, reopenSpec]);

  const reconnectTerminal = useCallback((workspaceId: string) => {
    const terminal = terminalTabs.find((item) => item.id === workspaceId);
    const spec = terminal?.reopen ?? (terminal && !terminal.remoteProtocol ? { kind: "local" as const, target: terminal.localTarget, label: terminal.label, savedId: terminal.savedId } : null);
    if (!spec) {
      setConnectionError("This tab cannot be reconnected automatically; reopen its saved session instead.");
      return;
    }
    // A pinned tab cannot be closed; the pin moves to the tab that replaces it.
    const pinned = pinnedTabsRef.current.includes(workspaceId);
    if (pinned) {
      pinnedTabsRef.current = pinnedTabsRef.current.filter((id) => id !== workspaceId);
      setPinnedTabs(pinnedTabsRef.current);
    }
    closeTerminal(workspaceId);
    reopenSpec(spec, pinned);
  }, [closeTerminal, reopenSpec, terminalTabs]);

  const openSessionGroup = useCallback(async (path: string, onlyIds?: string[]) => {
    if (groupRun?.running) {
      setConnectionError("A session group is already opening. Cancel it before starting another.");
      return;
    }
    const members = savedSessions.filter((session) => session.protocol === "SSH" && inFolder(normalizeFolder(session.folder, "Unfiled"), path) && (!onlyIds || onlyIds.includes(session.id)));
    if (members.length === 0) {
      setSessionNotice(`No saved SSH sessions in "${path}".`);
      return;
    }
    groupCancelRef.current = false;
    const update = (id: string, patch: Partial<GroupRunItem>) => setGroupRun((current) => current && { ...current, items: current.items.map((item) => item.id === id ? { ...item, ...patch } : item) });
    setGroupRun({ folder: path, running: true, items: members.map((session) => ({ id: session.id, name: session.name, status: "queued" })) });
    let catalog = savedSessions;
    let pending = members;
    while (pending.length > 0) {
      const refused = new Set<string>();
      const reviews = new Map<string, { key: SshHostKeyInspection; sessions: SavedSession[] }>();
      await runBounded(pending, GROUP_OPEN_CONCURRENCY, async (session) => {
        update(session.id, { status: "connecting" });
        const result = await connectSavedSession(session, false, catalog);
        const key = result?.observedHostKey;
        const owner = key && hostKeyOwner(key, session, catalog);
        if (owner) {
          const id = JSON.stringify([key.host, key.port, key.fingerprint]);
          const review = reviews.get(id) ?? { key, sessions: [] };
          if (!review.sessions.includes(owner)) review.sessions.push(owner);
          reviews.set(id, review);
          refused.add(session.id);
        }
        update(session.id, owner ? { status: "new server", error: result } : result ? { status: "failed", error: result } : { status: "connected" });
      }, () => groupCancelRef.current, (session) => update(session.id, { status: "cancelled" }));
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
      pending = catalog.filter((session) => refused.has(session.id));
    }
    // Nothing left to act on: the connected tabs speak for themselves.
    setGroupRun((current) => current?.items.some((item) => item.status !== "connected")
      ? { ...current, running: false, items: current.items.map((item) => item.status === "new server" ? { ...item, status: "failed" } : item) }
      : null);
  }, [connectSavedSession, groupRun?.running, reviewSavedHostKeys, savedSessions]);

  const launchGroupCheckedRef = useRef(false);
  useEffect(() => {
    if (!IS_TAURI || launchGroupCheckedRef.current || savedSessions.length === 0) return;
    launchGroupCheckedRef.current = true;
    if (TABS_FROM_RESTART) return; // The same group is among the tabs that open again.
    void invoke<string | null>("launch_open_group").then((name) => {
      if (!name) return;
      const paths = folderTree(savedSessions.filter((session) => session.protocol === "SSH").map((session) => normalizeFolder(session.folder, "Unfiled"))).map((node) => node.path);
      const resolved = resolveGroupName(name, paths);
      if (resolved.kind === "match") void openSessionGroup(resolved.path);
      else if (resolved.kind === "ambiguous") setConnectionError(`--open-group "${name}" matches several groups: ${resolved.paths.join(", ")}. Use the full path, for example "${resolved.paths[0]}".`);
      else setConnectionError(`--open-group "${name}" does not match any session group.`);
    }).catch((error) => setConnectionError(`Could not read launch arguments: ${String(error)}`));
  }, [openSessionGroup, savedSessions]);

  useEffect(() => {
    if (!restoreTabs || !tabsRestoredRef.current) return;
    writeUiPref("restoreTabsList", JSON.stringify(restorableTabs(terminalTabs)));
  }, [restoreTabs, terminalTabs]);

  useEffect(() => {
    if (tabsRestoredRef.current || !sessionsLoadedRef.current) return;
    tabsRestoredRef.current = true;
    if (!restoreTabs && !TABS_FROM_RESTART) return;
    const saved = parseRestoredTabs(TABS_FROM_RESTART ?? readUiPref("restoreTabsList"));
    // The app always starts with one plain shell; let it stand in for the first saved one like it.
    let plainShells = terminalTabsRef.current.filter((terminal) => !terminal.remoteProtocol && !terminal.savedId).length;
    const sessionsToOpen: SavedSession[] = [];
    for (const tab of saved) {
      if ("savedId" in tab) {
        const session = savedSessions.find((item) => item.id === tab.savedId);
        if (session) sessionsToOpen.push(session);
      } else if (plainShells > 0 && !tab.cwd && (!tab.shell || tab.shell === "default")) plainShells -= 1;
      else startNewTerminal({ type: "default", shell: tab.shell, cwd: tab.cwd }, tab.label);
    }
    void runBounded(sessionsToOpen, GROUP_OPEN_CONCURRENCY, async (session) => { await connectSavedSession(session); }, () => false, () => undefined);
  }, [connectSavedSession, restoreTabs, savedSessions, startNewTerminal]);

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
    if (macroRunRef.current) {
      setConnectionError("A macro is already running. Cancel it before starting another one.");
      return;
    }
    const targets = [...new Set(targetIds)];
    if (targets.length === 0) {
      setConnectionError("Select at least one ready terminal before running a macro.");
      return;
    }
    const targetBindings = pinMacroTargets(targets, nativeTerminalIdsRef.current, terminalGenerationsRef.current);
    if (!targetBindings || targetBindings.some(({ workspaceId }) => terminalAuditStateRef.current.get(workspaceId) !== "connected")) {
      setConnectionError("The macro was not started because every selected terminal must be ready.");
      return;
    }
    const targetLabels = targets.map((id) => terminalTabsRef.current.find((terminal) => terminal.id === id)?.label ?? id);
    const warning = record.actions.some((action) => action.kind === "executeCommand" || action.kind === "openSession" || action.kind === "switchWorkspace")
      ? `Macro “${record.title}” includes command or session-control actions. Run it on ${targetLabels.join(", ")}?`
      : `Run macro “${record.title}” on ${targetLabels.join(", ")}?`;
    const approvalNote = record.approval === "eachAction" ? "Every action will ask for approval before it runs." : "Execution is visible and can be cancelled.";
    if (!await confirmAction(`${warning}\n\n${approvalNote} Do not include passwords or tokens in macro text.`)) return;
    if (macroRunRef.current || !macroTargetsStillBound(targetBindings, nativeTerminalIdsRef.current, terminalGenerationsRef.current)) {
      setConnectionError("The macro was not started because a selected terminal changed or another macro started during approval.");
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
            ? "execute a saved command (review its text in the editor)"
            : action.kind === "sendText"
              ? "send a saved text payload"
              : action.kind === "sendKey"
                ? `send the ${action.key} key`
                : action.kind === "wait"
                  ? `wait ${action.milliseconds} ms`
                  : action.kind === "openSession"
                    ? "open a saved session"
                    : "switch workspace";
          if (!await confirmAction(`Approve macro action ${index + 1}/${record.actions.length}: ${actionDescription}?\n\nNo action will run if you cancel.`)) {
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
          if (!terminalTabsRef.current.some((terminal) => terminal.id === action.workspaceId)) throw new Error("workspace target no longer exists");
          showTerminalTab(action.workspaceId);
        }
        if (action.kind === "openSession") {
          const session = savedSessions.find((item) => item.id === action.sessionId);
          if (!session) throw new Error("saved session target no longer exists");
          await connectSavedSession(session);
          await wait(100);
        }
      }
      macroRunRef.current = null;
      setMacroRun(null);
      setSessionNotice(`Macro “${record.title}” completed on ${targetLabels.length} terminal${targetLabels.length === 1 ? "" : "s"}.`);
      setConnectionError(null);
    } catch (error) {
      macroRunRef.current = null;
      setMacroRun(null);
      if (macroCancelRef.current || String(error).includes("cancelled")) {
        setSessionNotice(`Macro “${record.title}” cancelled before completion. Earlier actions may have run; check the targets before retrying.`);
        setConnectionError(null);
      } else if (String(error).includes("approval declined")) {
        setSessionNotice(`Macro “${record.title}” stopped before the next unapproved action.`);
        setConnectionError(null);
      } else {
        setConnectionError(`Macro “${record.title}” stopped: ${String(error)}. Earlier actions or other targets may have received input; check before retrying.`);
      }
    }
  }, [connectSavedSession, savedSessions, showTerminalTab, writeToExplicitTargets]);

  const cancelMacro = useCallback(() => {
    if (!macroRun) return;
    macroCancelRef.current = true;
    setSessionNotice(`Cancellation requested for macro “${macroRun.title}”.`);
  }, [macroRun]);

  const lastRemoteDirectory = useRef<{ sessionId: string; path: string } | null>(null);
  // The last listing of each SSH session, so returning to its tab shows it at once.
  const remoteDirectoryCache = useRef(new Map<string, { path: string; entries: RemoteEntry[] }>());
  const loadRemoteDirectory = useCallback(async (path: string, showCached = false) => {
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
    const cached = showCached ? remoteDirectoryCache.current.get(sessionId) : undefined;
    setRemoteEntries(cached?.entries ?? []);
    setRemotePath(path);
    setSftpStatus(cached ? "ready" : "loading");
    setRemoteDirectoryError(null);
    try {
      const entries = await invoke<RemoteEntry[]>("ssh_list_directory", {
        terminalId: sessionId,
        path,
      });
      if (!isCurrentRequest()) return;
      // An unchanged listing keeps its identity, so a background refresh draws nothing.
      if (!cached || JSON.stringify(cached.entries) !== JSON.stringify(entries)) setRemoteEntries(entries);
      // The host resolves relative paths, so entries reveal the absolute folder.
      const resolvedPath = path.startsWith("/") || !entries.length ? path : remoteParentPath(entries[0].path);
      setRemotePath(resolvedPath);
      lastRemoteDirectory.current = { sessionId, path: resolvedPath };
      rememberBounded(remoteDirectoryCache.current, sessionId, { path: resolvedPath, entries });
      setSftpStatus("ready");
    } catch (error) {
      if (!isCurrentRequest()) return;
      remoteDirectoryCache.current.delete(sessionId);
      setRemoteEntries([]);
      setSftpStatus("error");
      setRemoteDirectoryError(conciseSftpError(String(error)));
    }
  }, [remoteSessionId]);

  const navigateRemote = useCallback((path: string) => {
    void loadRemoteDirectory(path);
  }, [loadRemoteDirectory]);

  const remoteMonitorCache = useRef(new Map<string, { snapshot: RemoteMonitorSnapshot; at: number }>());
  const collectRemoteMonitor = useCallback(async () => {
    if (!remoteSessionId || remoteProtocol !== "ssh") return;
    if (!IS_TAURI) {
      setRemoteMonitorStatus("error");
      setRemoteMonitorError("Remote monitoring requires the desktop runtime.");
      return;
    }
    const sessionId = remoteSessionId;
    if (remoteMonitorRequestRef.current?.sessionId === sessionId) return;
    const requestId = ++remoteMonitorRequestSequenceRef.current;
    remoteMonitorRequestRef.current = { requestId, sessionId };
    const isCurrentRequest = () => {
      const current = remoteMonitorRequestRef.current;
      return current !== null && isCurrentSessionRequest(
        requestId,
        current.requestId,
        sessionId,
        remoteSessionIdRef.current,
      );
    };
    setRemoteMonitorStatus("loading");
    setRemoteMonitorError(null);
    try {
      const snapshot = await invoke<RemoteMonitorSnapshot>("ssh_collect_remote_monitor", { terminalId: sessionId });
      if (!isCurrentRequest()) return;
      rememberBounded(remoteMonitorCache.current, sessionId, { snapshot, at: Date.now() });
      setRemoteMonitor(snapshot);
      setRemoteMonitorStatus("ready");
    } catch (error) {
      if (!isCurrentRequest()) return;
      setRemoteMonitorStatus("error");
      setRemoteMonitorError(String(error));
    } finally {
      if (remoteMonitorRequestRef.current?.requestId === requestId) {
        remoteMonitorRequestRef.current = null;
      }
    }
  }, [remoteProtocol, remoteSessionId]);

  const pinRemoteFileConnection = useCallback((sessionId: string) => {
    // Native SSH IDs survive reconnect; pin the generation before any file approval.
    const workspace = terminalTabsRef.current.find((terminal) => (terminal.remoteProtocol === "ssh" || terminal.remoteProtocol === "ftp") && terminal.remoteSessionId === sessionId);
    const binding = workspace ? pinMacroTargets([workspace.id], nativeTerminalIdsRef.current, terminalGenerationsRef.current) : null;
    return () => {
      if (binding && macroTargetsStillBound(binding, nativeTerminalIdsRef.current, terminalGenerationsRef.current) && binding.every(({ workspaceId, nativeId }) => nativeId === sessionId && terminalAuditStateRef.current.get(workspaceId) === "connected")) return true;
      setSessionNotice("File action stopped because its connection changed or closed. Reopen the file or action after reconnecting.");
      return false;
    };
  }, []);

  const openEditorDocument = useCallback(async (sessionId: string, path: string, encoding: RemoteTextDocument["encoding"], stillConnected: () => boolean, requestIsCurrent: () => boolean) => {
    const existing = editorDocsRef.current.find((doc) => doc.sessionId === sessionId && doc.document.path === path);
    if (existing) {
      setActiveEditorId(existing.id);
      return;
    }
    const document = await invoke<RemoteTextDocument>("ssh_open_remote_text_file", { terminalId: sessionId, path, encoding });
    if (!requestIsCurrent() || !stillConnected()) return;
    // Register the editor with the native quit path before exposing its input.
    await invoke("remote_editor_set_open", { open: true });
    if (!requestIsCurrent() || !stillConnected()) {
      if (editorDocsRef.current.length === 0) await invoke("remote_editor_set_open", { open: false });
      return;
    }
    editorCounterRef.current += 1;
    const id = `editor-${editorCounterRef.current}`;
    setEditorDocs((current) => [...current, { id, sessionId, document, stillConnected }]);
    setActiveEditorId(id);
    setConnectionError(null);
  }, []);

  const openRemoteTextFile = useCallback(async (entry: RemoteEntry, encoding: RemoteTextDocument["encoding"]) => {
    if (!remoteSessionId || !entry.isRegular) return;
    const sessionId = remoteSessionId;
    const stillConnected = pinRemoteFileConnection(sessionId);
    if (!stillConnected()) return;
    const requestId = ++remoteFileOpenRequestRef.current;
    const requestIsCurrent = () => isCurrentSessionRequest(
      requestId, remoteFileOpenRequestRef.current, sessionId, remoteSessionIdRef.current,
    );
    try {
      await openEditorDocument(sessionId, entry.path, encoding, stillConnected, requestIsCurrent);
    } catch (error) {
      if (!requestIsCurrent()) return;
      setConnectionError(`Remote file could not be opened: ${String(error)}`);
    }
  }, [openEditorDocument, pinRemoteFileConnection, remoteSessionId]);

  const openEditorPath = useCallback(async (typedPath: string) => {
    const base = editorDocsRef.current.find((doc) => doc.id === activeEditorId);
    const path = typedPath.trim();
    if (!base || !path) return;
    if (!base.stillConnected()) throw new Error("The SSH connection changed or closed. Reopen the file first.");
    const absolute = path.startsWith("/") ? path : `${remoteParentPath(base.document.path).replace(/\/$/, "")}/${path}`;
    await openEditorDocument(base.sessionId, absolute, base.document.encoding, base.stillConnected, () => true);
  }, [activeEditorId, openEditorDocument]);

  const closeEditorDoc = useCallback(async (id: string) => {
    const docs = editorDocsRef.current;
    const index = docs.findIndex((doc) => doc.id === id);
    if (index === -1) return;
    const remaining = docs.filter((doc) => doc.id !== id);
    if (remaining.length === 0) {
      await invoke("remote_editor_set_open", { open: false });
      setRemoteEditorQuitBlocked(false);
    }
    setEditorDocs(remaining);
    setActiveEditorId((current) => current === id ? (remaining[Math.min(index, remaining.length - 1)]?.id ?? null) : current);
  }, []);

  const closeAllEditors = useCallback(async () => {
    await invoke("remote_editor_set_open", { open: false });
    setEditorDocs([]);
    setActiveEditorId(null);
    setRemoteEditorQuitBlocked(false);
  }, []);

  const replaceEditorDocument = useCallback((id: string, document: RemoteTextDocument) => {
    setEditorDocs((current) => current.map((doc) => doc.id === id ? { ...doc, document } : doc));
  }, []);

  const reloadRemoteTextFile = useCallback(async (id: string, dirty: boolean) => {
    const target = editorDocsRef.current.find((doc) => doc.id === id);
    if (!target) throw new Error("Reopen the file before reloading.");
    const reloaded = await reloadRemoteEditorDocument({
      dirty,
      confirmDiscard: () => confirmAction("Reload this file from the server? Unsaved local changes will be discarded only if the read succeeds."),
      stillConnected: target.stillConnected,
      read: () => invoke<RemoteTextDocument>("ssh_open_remote_text_file", {
        terminalId: target.sessionId,
        path: target.document.path,
        encoding: target.document.encoding,
      }),
    });
    if (!reloaded) return null;
    replaceEditorDocument(id, reloaded);
    setSessionNotice(`Reloaded ${reloaded.path}.`);
    return reloaded;
  }, [replaceEditorDocument]);

  const afterRemoteSave = useCallback((sessionId: string, saved: RemoteTextDocument) => {
    setSessionNotice(remoteEditorSaveNotice(saved.path, saved.backupCleanupFailed));
    if (remoteSessionIdRef.current === sessionId) {
      setConnectionError(null);
      void loadRemoteDirectory(remotePath);
    }
  }, [loadRemoteDirectory, remotePath]);

  const saveRemoteTextFile = useCallback(async (id: string, content: string, encoding: RemoteTextDocument["encoding"]) => {
    const target = editorDocsRef.current.find((doc) => doc.id === id);
    if (!target) return;
    if (!target.stillConnected()) throw new Error("The SSH connection changed or closed. Reopen the file before saving.");
    const saved = await invoke<RemoteTextDocument>("ssh_save_remote_text_file", {
      terminalId: target.sessionId,
      path: target.document.path,
      expectedRevision: target.document.revision,
      content,
      encoding,
    });
    replaceEditorDocument(id, saved);
    afterRemoteSave(target.sessionId, saved);
  }, [afterRemoteSave, replaceEditorDocument]);

  const saveRemoteTextFileAs = useCallback(async (id: string, path: string, content: string, encoding: RemoteTextDocument["encoding"], overwrite: boolean) => {
    const target = editorDocsRef.current.find((doc) => doc.id === id);
    if (!target) return;
    if (!target.stillConnected()) throw new Error("The SSH connection changed or closed. Reopen the file before saving.");
    const saved = await invoke<RemoteTextDocument>("ssh_save_remote_text_file_as", {
      terminalId: target.sessionId,
      path,
      content,
      encoding,
      overwrite,
    });
    replaceEditorDocument(id, saved);
    afterRemoteSave(target.sessionId, saved);
  }, [afterRemoteSave, replaceEditorDocument]);

  /** An FTP tab moves files only over FTP. */
  const transportOf = (sessionId: string, wanted: TransferProtocol): TransferProtocol =>
    terminalTabsRef.current.some((terminal) => terminal.remoteSessionId === sessionId && terminal.remoteProtocol === "ftp") ? "ftp" : wanted;

  const startDownload = useCallback(async (entry: RemoteEntry, wanted: TransferProtocol) => {
    if (!remoteSessionId) return;
    const protocol = transportOf(remoteSessionId, wanted);
    const stillConnected = pinRemoteFileConnection(remoteSessionId);
    if (!stillConnected()) return;
    let localPath: string | null = null;
    if (IS_TAURI) {
      try {
        localPath = await invoke<string | null>("local_pick_download_path", {
          kind: entry.isDirectory ? "directory" : "file",
          suggestedName: entry.name,
        });
      } catch (error) {
        setConnectionError(`Local destination picker failed: ${String(error)}`);
        return;
      }
    } else {
      localPath = await promptText(entry.isDirectory ? "Local destination directory" : "Local destination path", entry.name);
    }
    if (!localPath?.trim() || !stillConnected()) return;
    if (remoteSessionIdRef.current !== remoteSessionId) {
      setSessionNotice("Download setup stopped because the active session changed.");
      return;
    }
    const overwrite = await chooseOverwrite(entry.isDirectory ? "Choose how existing files inside this directory should be handled." : "Choose how an existing local destination should be handled.");
    if (overwrite === null || !stillConnected() || remoteSessionIdRef.current !== remoteSessionId) return;
    try {
      await invoke("ssh_download", {
        terminalId: remoteSessionId,
        request: { remotePath: entry.path, localPath, protocol, overwrite, recursive: entry.isDirectory },
      });
      setConnectionError(null);
    } catch (error) {
      setConnectionError(String(error));
    }
  }, [pinRemoteFileConnection, remoteSessionId]);

  const startUpload = useCallback(async (wanted: TransferProtocol, pickerKind: LocalUploadPickerKind = "files", droppedPaths: string[] = []) => {
    if (!remoteSessionId) return;
    const protocol = transportOf(remoteSessionId, wanted);
    const stillConnected = pinRemoteFileConnection(remoteSessionId);
    if (!stillConnected()) return;
    if (remoteListingSessionId !== remoteSessionId || sftpStatus !== "ready") {
      setConnectionError("Wait for remote files to load before uploading.");
      return;
    }
    let paths = normalizeDroppedUploadPaths(droppedPaths);
    if (!paths) {
      setConnectionError(`Drop up to ${MAX_DROPPED_UPLOADS} files or folders at a time. Split this selection into smaller groups and try again.`);
      return;
    }
    if (paths.length === 0 && IS_TAURI) {
      try {
        paths = await invoke<string[]>("local_pick_upload_paths", { kind: pickerKind });
      } catch (error) {
        setConnectionError(`Local file picker failed: ${String(error)}`);
        return;
      }
    }
    if (paths.length === 0 && !IS_TAURI) {
      const localPath = await promptText("Local file or directory to upload", "");
      paths = localPath?.trim() ? [localPath] : [];
    }
    for (const localPath of paths) {
      if (!stillConnected()) return;
      if (remoteSessionIdRef.current !== remoteSessionId) {
        setSessionNotice("Upload setup stopped because the active session changed.");
        return;
      }
      const fallbackName = localPath.split(/[\\/]/).pop() || "upload.bin";
      const defaultRemotePath = remoteChildPath(remotePath, fallbackName);
      const destination = await promptText("Remote destination path", defaultRemotePath);
      if (!destination?.trim()) break;
      if (!stillConnected() || remoteSessionIdRef.current !== remoteSessionId) return;
      const overwrite = await chooseOverwrite("Choose how existing remote files should be handled. Create only refuses replacement.");
      if (overwrite === null || !stillConnected() || remoteSessionIdRef.current !== remoteSessionId) return;
      try {
        await invoke("ssh_upload", {
          terminalId: remoteSessionId,
          request: { remotePath: destination, localPath, protocol, overwrite, recursive: protocol !== "scp" },
        });
        setConnectionError(null);
      } catch (error) {
        setConnectionError(`Upload could not start: ${String(error)}. Remaining files were not queued; select them again after resolving the error.`);
        return;
      }
    }
  }, [pinRemoteFileConnection, remoteListingSessionId, remotePath, remoteSessionId, sftpStatus]);

  useEffect(() => {
    if (!IS_TAURI || !remoteFilesVisible || terminalStatus !== "connected") {
      setLocalDropActive(false);
      return;
    }

    let disposed = false;
    let unlistenDragDrop: (() => void) | undefined;
    void getCurrentWebview().onDragDropEvent((event: TauriEvent<DragDropEvent>) => {
      if (disposed) return;
      if (event.payload.type === "leave") {
        setLocalDropActive(false);
        return;
      }
      const bounds = sftpDockRef.current?.getBoundingClientRect();
      const inside = activeView === "files" || filesInTab || !!bounds && dropHitsPanel(event.payload.position, bounds, window.devicePixelRatio, navigator.platform.includes("Win"));
      if (event.payload.type === "drop") {
        setLocalDropActive(false);
        if (!inside) return;
        if (!event.payload.paths.some((path) => path.trim())) return;
        void startUpload("sftp", "files", event.payload.paths);
      } else {
        setLocalDropActive(inside);
      }
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlistenDragDrop = unlisten;
    }).catch((error) => {
      if (!disposed) setConnectionError(`Native file drop is unavailable: ${String(error)}`);
    });

    return () => {
      disposed = true;
      setLocalDropActive(false);
      unlistenDragDrop?.();
    };
  }, [activeView, filesInTab, remoteFilesVisible, startUpload, terminalStatus]);

  const openRemoteExternal = useCallback(async (entry: RemoteEntry, chooser: boolean) => {
    const sessionId = remoteSessionIdRef.current;
    if (!IS_TAURI || !sessionId || !entry.isRegular) return;
    if (!isSafeToOpen(entry.name) && !await confirmAction(`“${entry.name}” may run code on this computer when opened with its default program. Open it only if you trust this server.`, "Open this file?", "Open")) return;
    setSessionNotice(`Downloading ${entry.name} to open it…`);
    const listener: { stop: UnlistenFn | null } = { stop: null };
    try {
      const localPath = await invoke<string>("local_open_prepare", { name: entry.name });
      const finished = new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error("The download took too long.")), 5 * 60 * 1000);
        void listen<SshTransferEvent>("sftp://transfer", (event) => {
          const transfer = event.payload;
          if (transfer.terminalId !== sessionId || transfer.direction !== "download" || transfer.source !== entry.path) return;
          if (transfer.state === "completed") { window.clearTimeout(timer); resolve(); }
          if (transfer.state === "failed" || transfer.state === "cancelled") { window.clearTimeout(timer); reject(new Error(transfer.error ?? `The download was ${transfer.state}.`)); }
        }).then((unlisten) => { listener.stop = unlisten; });
      });
      await invoke("ssh_download", { terminalId: sessionId, request: { remotePath: entry.path, localPath, protocol: transportOf(sessionId, "sftp"), overwrite: true, recursive: false } });
      await finished;
      await invoke("local_open_file", { path: localPath, chooser });
      setSessionNotice(null);
    } catch (error) {
      setSessionNotice(null);
      setConnectionError(`Could not open ${entry.name}: ${String(error instanceof Error ? error.message : error)}`);
    } finally {
      listener.stop?.();
    }
  }, []);

  const retryTransfer = useCallback(async (transfer: SshTransferEvent) => {
    if (!IS_TAURI) {
      setConnectionError("Transfer retry requires the desktop runtime.");
      return;
    }
    const stillConnected = pinRemoteFileConnection(transfer.terminalId);
    if (!stillConnected()) return;
    const remotePath = transfer.direction === "download" ? transfer.source : transfer.destination;
    const localPath = transfer.direction === "download" ? transfer.destination : transfer.source;
    const overwrite = await confirmAction(`Retry this transfer and allow replacing the destination?\n\n${quoteRemotePromptPath(remotePath)}`);
    if (!overwrite || !stillConnected()) return;
    const command = transfer.direction === "download" ? "ssh_download" : "ssh_upload";
    try {
      await invoke(command, {
        terminalId: transfer.terminalId,
        request: {
          remotePath,
          localPath,
          protocol: transfer.protocol,
          overwrite: true,
          recursive: transfer.recursive,
        },
      });
      setConnectionError(null);
      setSessionNotice(`Retry queued for ${remotePath}.`);
    } catch (error) {
      setConnectionError(`Transfer retry failed: ${String(error)}`);
    }
  }, [pinRemoteFileConnection]);

  const createRemoteDirectory = useCallback(async () => {
    if (!remoteSessionId) return;
    const stillConnected = pinRemoteFileConnection(remoteSessionId);
    if (!stillConnected()) return;
    const defaultPath = remoteChildPath(remotePath, "new-folder");
    const path = await promptText("Remote folder path", defaultPath);
    if (!path?.trim() || !stillConnected() || remoteSessionIdRef.current !== remoteSessionId) return;
    try {
      await invoke("ssh_create_remote_directory", { terminalId: remoteSessionId, path });
      setConnectionError(null);
      await loadRemoteDirectory(remotePath);
    } catch (error) {
      setConnectionError(String(error));
    }
  }, [loadRemoteDirectory, pinRemoteFileConnection, remotePath, remoteSessionId]);

  const renameRemote = useCallback(async (entry: RemoteEntry) => {
    if (!remoteSessionId) return;
    const stillConnected = pinRemoteFileConnection(remoteSessionId);
    if (!stillConnected()) return;
    const nextName = await promptText(`New remote name or path for ${quoteRemotePromptPath(entry.path)}`, entry.name);
    if (!nextName?.trim() || !stillConnected() || remoteSessionIdRef.current !== remoteSessionId) return;
    const target = nextName.includes("/") ? nextName : remoteChildPath(remoteParentPath(entry.path), nextName);
    try {
      await invoke("ssh_rename_remote", { terminalId: remoteSessionId, from: entry.path, to: target });
      setConnectionError(null);
      await loadRemoteDirectory(remotePath);
    } catch (error) {
      setConnectionError(String(error));
    }
  }, [loadRemoteDirectory, pinRemoteFileConnection, remotePath, remoteSessionId]);

  const deleteRemote = useCallback(async (entry: RemoteEntry) => {
    if (!remoteSessionId) return;
    const stillConnected = pinRemoteFileConnection(remoteSessionId);
    const kind = entry.isSymlink ? "symbolic link" : entry.isDirectory ? "directory" : "file";
    const details = entry.isSymlink ? "\n\nThe link itself will be removed; its target will be kept." : entry.isDirectory ? "\n\nOnly empty directories can be deleted." : "";
    if (!stillConnected() || !await confirmAction(`Delete this ${kind} from the server?\n\n${quoteRemotePromptPath(entry.path)}${details}\n\nThis cannot be undone.`, "Delete from server?", "Delete from server") || !stillConnected() || remoteSessionIdRef.current !== remoteSessionId) return;
    try {
      await invoke("ssh_delete_remote", { terminalId: remoteSessionId, path: entry.path });
      setConnectionError(null);
      await loadRemoteDirectory(remotePath);
    } catch (error) {
      setConnectionError(String(error));
    }
  }, [loadRemoteDirectory, pinRemoteFileConnection, remotePath, remoteSessionId]);

  const setRemotePermissions = useCallback(async (entry: RemoteEntry) => {
    if (!remoteSessionId) return;
    const stillConnected = pinRemoteFileConnection(remoteSessionId);
    if (!stillConnected()) return;
    if (entry.isSymlink) {
      setConnectionError("Select the link target explicitly to change its permissions.");
      return;
    }
    const current = entry.permissions == null ? "644" : (entry.permissions & 0o7777).toString(8).padStart(3, "0");
    const value = await promptText(`Set POSIX mode for ${quoteRemotePromptPath(entry.path)} (octal 0000–7777)`, current);
    if (value === null || !stillConnected() || remoteSessionIdRef.current !== remoteSessionId) return;
    const normalized = value.trim();
    if (!/^[0-7]{3,4}$/.test(normalized)) {
      setConnectionError("Permissions must be an octal mode with 3 or 4 digits, for example 640.");
      return;
    }
    if (!await confirmAction(`Apply mode ${normalized} to ${quoteRemotePromptPath(entry.path)}?`) || !stillConnected() || remoteSessionIdRef.current !== remoteSessionId) return;
    try {
      await invoke("ssh_set_remote_permissions", {
        terminalId: remoteSessionId,
        path: entry.path,
        permissions: Number.parseInt(normalized, 8),
      });
      setConnectionError(null);
      setSessionNotice(`Updated permissions for ${entry.name} to ${normalized}.`);
      await loadRemoteDirectory(remotePath);
    } catch (error) {
      setConnectionError(String(error));
    }
  }, [loadRemoteDirectory, pinRemoteFileConnection, remotePath, remoteSessionId]);

  const copyRemotePath = useCallback(async (entry: RemoteEntry) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(entry.path);
        setSessionNotice(`Copied remote path ${entry.path}.`);
      } else {
        setSessionNotice(null);
        await promptText("Copy remote path", entry.path, { multiline: true, readOnly: true });
      }
    } catch (error) {
      setConnectionError(`Remote path could not be copied: ${String(error)}`);
    }
  }, []);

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
      setNetworkError("Enter an explicit hostname or IP address.");
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError("Timeout must be an integer between 50 and 60000 milliseconds.");
      setNetworkStatus("error");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError("Network diagnostics require the desktop runtime.");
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
      setNetworkError("Enter an explicit hostname or IP address.");
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      setNetworkError("Port must be an integer between 1 and 65535.");
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError("Timeout must be an integer between 50 and 60000 milliseconds.");
      setNetworkStatus("error");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError("Network diagnostics require the desktop runtime.");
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
      setNetworkError("Enter an explicit hostname or IP address.");
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      setNetworkError("Port must be an integer between 1 and 65535.");
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError("Timeout must be an integer between 50 and 60000 milliseconds.");
      setNetworkStatus("error");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError("SSH fingerprint inspection requires the desktop runtime.");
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
      setNetworkError(`Diagnostic cancellation failed: ${String(error)}`);
    }
  }, []);

  const startNetworkPing = useCallback(async () => {
    const host = networkHost.trim();
    const timeoutMs = Number(networkTimeout);
    if (!host) {
      setNetworkError("Enter an explicit hostname or IP address.");
      setNetworkDiagnosticStatus("failed");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError("Timeout must be an integer between 50 and 60000 milliseconds.");
      setNetworkDiagnosticStatus("failed");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError("Network diagnostics require the desktop runtime.");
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
      setNetworkError("Enter an explicit hostname or IP address.");
      setNetworkDiagnosticStatus("failed");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000 || !Number.isInteger(maxHops) || maxHops < 1 || maxHops > 32) {
      setNetworkError("Timeout must be 50–60000 ms and max hops must be between 1 and 32.");
      setNetworkDiagnosticStatus("failed");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError("Network diagnostics require the desktop runtime.");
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
      setNetworkError("Enter an explicit hostname or IP address.");
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(startPort) || !Number.isInteger(endPort) || startPort < 1 || endPort < startPort || endPort > 65_535 || endPort - startPort + 1 > 4_096) {
      setNetworkError("Port range must be explicit, valid, and no larger than 4096 ports.");
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 128) {
      setNetworkError("Concurrency must be an integer between 1 and 128.");
      setNetworkStatus("error");
      return;
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 60_000) {
      setNetworkError("Timeout must be an integer between 50 and 60000 milliseconds.");
      setNetworkStatus("error");
      return;
    }
    if (!IS_TAURI) {
      setNetworkError("Network diagnostics require the desktop runtime.");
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
      setNetworkError(`Scan cancellation failed: ${String(error)}`);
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
        setNetworkError(payload.error ?? "Network scan failed.");
      }
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => {
      if (!disposed) {
        setNetworkScanStatus("failed");
        setNetworkError(`Network scan updates are unavailable: ${String(error)}`);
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
      if (payload.state === "failed") setNetworkError(payload.error ?? "Network diagnostic failed.");
      if (payload.state === "cancelled") setNetworkError(null);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => {
      if (!disposed) {
        setNetworkDiagnosticStatus("failed");
        setNetworkError(`Network diagnostic updates are unavailable: ${String(error)}`);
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
    const cached = remoteSessionId ? remoteDirectoryCache.current.get(remoteSessionId) : undefined;
    const previous = lastRemoteDirectory.current;
    void loadRemoteDirectory(cached?.path ?? (previous?.sessionId === remoteSessionId ? previous.path : "."), true);
  }, [loadRemoteDirectory, remoteFilesVisible, remoteSessionId, terminalStatus]);

  useEffect(() => {
    const cached = remoteSessionId ? remoteMonitorCache.current.get(remoteSessionId) : undefined;
    setRemoteMonitor(cached?.snapshot ?? null);
    setRemoteMonitorStatus(cached ? "ready" : "idle");
    setRemoteMonitorError(null);
    setRemoteMonitorLive(false);
  }, [remoteSessionId]);

  useEffect(() => {
    const wanted = activeView === "monitor" || (monitorBar && activeView === "terminal");
    if (wanted && remoteSessionId && remoteProtocol === "ssh" && remoteMonitorStatus === "idle") {
      void collectRemoteMonitor();
    }
  }, [activeView, collectRemoteMonitor, monitorBar, remoteMonitorStatus, remoteProtocol, remoteSessionId]);

  useEffect(() => {
    const pollSeconds = remoteMonitorLive && activeView === "monitor" ? remoteMonitorIntervalSeconds : MONITOR_BAR_INTERVAL_SECONDS;
    const barWanted = monitorBar && activeView === "terminal";
    if (!(remoteMonitorLive && activeView === "monitor") && !barWanted) return;
    if (!remoteSessionId || remoteProtocol !== "ssh") return;
    let disposed = false;
    let timer: number | undefined;
    const generation = ++remoteMonitorGenerationRef.current;

    const refresh = async () => {
      if (disposed) return;
      await collectRemoteMonitor();
      if (!disposed && generation === remoteMonitorGenerationRef.current) {
        timer = window.setTimeout(refresh, pollSeconds * 1000);
      }
    };

    const cached = remoteMonitorCache.current.get(remoteSessionId);
    const freshFor = cached ? cached.at + pollSeconds * 1000 - Date.now() : 0;
    if (freshFor > 0) timer = window.setTimeout(refresh, freshFor);
    else void refresh();
    return () => {
      disposed = true;
      remoteMonitorGenerationRef.current += 1;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeView, collectRemoteMonitor, monitorBar, remoteMonitorIntervalSeconds, remoteMonitorLive, remoteProtocol, remoteSessionId]);

  useEffect(() => {
    if (!IS_TAURI) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<"close-remote-editor" | "closing">("app://shutdown", ({ payload }) => {
      if (payload === "close-remote-editor") {
        setRemoteEditorQuitBlocked(true);
        forgetTabsForRestart();
        return;
      }
      macroCancelRef.current = true;
      setBroadcast(null);
      macroRecordingRef.current = null;
      setMacroRecording(null);
      setRemoteMonitorLive(false);
      setClosing(true);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => {
      if (!disposed) setConnectionError(`Shutdown status updates are unavailable: ${String(error)}`);
    });
    return () => { disposed = true; unlisten?.(); };
  }, [setBroadcast]);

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
      if (!disposed) setConnectionError(`Transfer updates are unavailable: ${String(error)}`);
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
    // A focused remote desktop receives every shortcut, as in MobaXterm.
    const inRemoteDesktop = (event: KeyboardEvent) => event.target instanceof HTMLElement && event.target.classList.contains("remote-desktop-canvas");
    const isEmergency = (event: KeyboardEvent) => event.key === "Escape" || matchesShortcut(event, settings.keyboard.emergencyBroadcastDisable);
    const onEmergencyKeyDown = (event: KeyboardEvent) => {
      if (!isEmergency(event) && !broadcastOpen && editorDocs.length === 0 && !document.querySelector("dialog[open]")
          && inTerminal(event)
          && (matchesShortcut(event, settings.keyboard.nextTab) || matchesShortcut(event, settings.keyboard.previousTab))) {
        event.preventDefault();
        event.stopPropagation();
        cycleTerminal(matchesShortcut(event, settings.keyboard.nextTab) ? 1 : -1);
        return;
      }
      if (inRemoteDesktop(event) && !isEmergency(event)) return;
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
      if (isEmergency(event) || broadcastOpen || inRemoteDesktop(event)) return;
      if (editorDocs.length > 0 || document.querySelector("dialog[open]")) {
        if (matchesShortcut(event, settings.keyboard.closeTab)) event.preventDefault();
        return;
      }
      const terminalTarget = inTerminal(event);
      const matches = (shortcut: string) => matchesTerminalShortcut(event, shortcut) || (!terminalTarget && matchesShortcut(event, shortcut));
      if (isEditableKeyboardTarget(event.target) && !terminalTarget) return;
      const zoomModifier = usesMacShortcuts() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (terminalTarget && zoomModifier && !event.altKey) {
        if (event.key === "=" || event.key === "+") {
          event.preventDefault();
          adjustTerminalFontSize("increase");
          return;
        }
        if (event.key === "-") {
          event.preventDefault();
          adjustTerminalFontSize("decrease");
          return;
        }
        if (event.key === "0") {
          event.preventDefault();
          adjustTerminalFontSize("reset");
          return;
        }
      }
      const mac = usesMacShortcuts();
      if (terminalTarget && !mac && matchesShortcut(event, "Ctrl+Shift+C")) {
        event.preventDefault();
        if (terminalInstancesRef.current.get(selectedTerminalId)?.terminal.hasSelection()) void copyTerminalSelection();
        return;
      }
      if (matchesShortcut(event, "Mod+Shift+R")) {
        event.preventDefault();
        void renameTerminal(selectedTerminalId);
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
        closeTerminal(selectedTerminalId);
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
        setQuickConnectOpen(true);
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
      }
    };
    // xterm swallows the keys it knows, so inside a terminal the app looks first.
    const onTerminalKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !inTerminal(event)) return;
      onKeyDown(event);
      if (event.defaultPrevented) event.stopPropagation();
    };
    const onPageKeyDown = (event: KeyboardEvent) => {
      if (!inTerminal(event)) onKeyDown(event);
    };
    window.addEventListener("keydown", onEmergencyKeyDown, true);
    window.addEventListener("keydown", onTerminalKeyDown, true);
    window.addEventListener("keydown", onPageKeyDown);
    return () => {
      window.removeEventListener("keydown", onEmergencyKeyDown, true);
      window.removeEventListener("keydown", onTerminalKeyDown, true);
      window.removeEventListener("keydown", onPageKeyDown);
    };
  }, [activeTerminalId, activeView, adjustTerminalFontSize, broadcastOpen, cancelMacro, closeBroadcastSettings, closeTerminal, closeTerminalSearch, closing, copyTerminalSelection, cycleTerminal, editorDocs.length, focusPane, macroRecording, macroRun, moveTerminal, openSplit, renameTerminal, reopenClosedTerminal, requestTerminalFocus, selectedTerminalId, settings.keyboard, showTerminalTab, startNewTerminal, stopBroadcast, stopMacroRecording, terminalLayout, terminalSearchOpen, terminalTabs]);

  // Typing stays instant: the list catches up with the deferred query.
  const deferredSearch = useDeferredValue(search);
  const filteredSessions = useMemo(() => sessionRows.filter((session) => {
    const matchesSearch = `${session.name} ${session.detail} ${session.type} ${session.tags.join(" ")}`.toLowerCase().includes(deferredSearch.toLowerCase());
    return matchesSearch && (!favoritesOnly || session.favorite || (session.type !== "LOCAL" && inAnyFolder(session.folder, pinnedGroups))) && (!recentOnly || session.lastUsedAt != null);
  }).sort((first, second) => recentOnly ? (second.lastUsedAt ?? 0) - (first.lastUsedAt ?? 0) : first.name.localeCompare(second.name, undefined, { numeric: true, sensitivity: "base" })), [deferredSearch, favoritesOnly, pinnedGroups, recentOnly, sessionRows]);
  const localSessionCount = filteredSessions.filter((session) => session.type === "LOCAL").length;
  const webQuery = deferredSearch.trim().toLowerCase();
  const visibleWebBookmarks = useMemo(() => IS_TAURI && !recentOnly ? webBookmarks.filter((item) => (!favoritesOnly || inAnyFolder(item.folder, pinnedGroups)) && (!webQuery || `${item.name} ${item.url}`.toLowerCase().includes(webQuery))) : [], [favoritesOnly, pinnedGroups, recentOnly, webBookmarks, webQuery]);
  const remoteSessionCount = filteredSessions.filter((session) => session.type !== "LOCAL").length + visibleWebBookmarks.length;
  // The session tree can hold thousands of imported rows: rebuild it only when its data changes, not on every app render.
  const duplicateFromList = useCallback(async (session: SavedSession) => {
    try {
      const copyName = await duplicateSavedSession(session);
      if (copyName) setSessionNotice(`Duplicated as ${copyName}.`);
    } catch (error) {
      setConnectionError(`Session duplicate failed: ${String(error)}`);
    }
  }, [duplicateSavedSession]);
  const sessionActionsRef = useRef({ savedSessions, connectSavedSession, openSavedLocalSession, startNewTerminal, deleteSavedSession, duplicateFromList, toggleFavorite, openSessionGroup });
  useEffect(() => {
    sessionActionsRef.current = { savedSessions, connectSavedSession, openSavedLocalSession, startNewTerminal, deleteSavedSession, duplicateFromList, toggleFavorite, openSessionGroup };
  });
  const groupRunning = Boolean(groupRun?.running);
  const activeSavedId = activeTerminal?.savedId ?? activeTerminal?.profileId;
  const sessionTree = useMemo(() => <>
            {localSessionCount > 0 && <div className="folder-heading"><ChevronDown size={13} /> Local terminals <span>{localSessionCount}</span></div>}
            {filteredSessions.filter((session) => session.type === "LOCAL").map((session) => (
              <SessionRow key={session.id ?? session.name} {...session} active={session.id === activeSavedId} accent={sessionAccents.get(session.id ?? "")} onSelect={() => {
                const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                if (saved) sessionActionsRef.current.openSavedLocalSession(saved);
                else sessionActionsRef.current.startNewTerminal();
              }} onEdit={session.id ? () => {
                const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                if (saved) editSavedSession(saved);
              } : undefined} onDuplicate={session.id ? () => {
                const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                if (saved) void sessionActionsRef.current.duplicateFromList(saved);
              } : undefined} onDelete={session.id ? () => {
                const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                if (saved) void sessionActionsRef.current.deleteSavedSession(saved);
              } : undefined} onToggleFavorite={() => void sessionActionsRef.current.toggleFavorite(session)} />
            ))}
            {remoteSessionCount > 0 && <div className="folder-heading muted-folder"><ChevronDown size={13} /> Servers <span>{remoteSessionCount}</span></div>}
            {(() => {
              const remoteRows = filteredSessions.filter((session) => session.type !== "LOCAL");
              const grouped = new Map(groupSessionsByFolder(remoteRows).map(([folder, sessions]) => [normalizeFolder(folder, "Unfiled"), sessions] as const));
              const webByFolder = new Map<string, WebBookmark[]>();
              for (const item of visibleWebBookmarks) {
                const key = normalizeFolder(item.folder, "Unfiled");
                webByFolder.set(key, [...(webByFolder.get(key) ?? []), item]);
              }
              const nodes = folderTree([...remoteRows.map((session) => normalizeFolder(session.folder, "Unfiled")), ...webByFolder.keys()]);
              const sshIdsByFolder = sshSessionIdsByFolder(remoteRows);
              const folded = deferredSearch ? new Set<string>() : collapsedFolders;
              const hidden = (path: string) => [...folded].some((collapsed) => path !== collapsed && inFolder(path, collapsed));
              const items: VirtualItem[] = [];
              for (const node of nodes) {
                if (hidden(node.path)) continue;
                const collapsed = folded.has(node.path);
                const sessions = collapsed ? [] : grouped.get(node.path) ?? [];
                const ids = sshIdsByFolder.get(node.path) ?? [];
                const sshCount = ids.length;
                items.push({ key: `folder:${node.path}`, height: FOLDER_ITEM_HEIGHT, depth: node.depth, node: (
                <div onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setTreeMenu({ kind: "folder", path: node.path, x: event.clientX, y: event.clientY }); }} className={`folder-heading nested-folder${folderStyles[node.path]?.color ? " colored" : ""}`} style={{ "--folder-hue": groupHue(node.path), "--folder-color": folderStyles[node.path]?.color } as CSSProperties}>
                  <button type="button" className="folder-toggle" aria-expanded={!collapsed} title={node.path} onClick={() => setCollapsedFolders((current) => { const next = new Set(current); if (next.has(node.path)) next.delete(node.path); else next.add(node.path); return next; })}>
                    {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}<FolderGlyph icon={folderStyles[node.path]?.icon} image={folderStyles[node.path]?.image} /> <span className="folder-name">{node.name}</span>
                  </button>
                  <button type="button" className="folder-open-all folder-edit-btn" aria-label={`Edit folder ${node.path}`} title="Edit folder: name, color, icon" onClick={() => setEditingFolder(node.path)}><Pencil size={11} /></button>
                  {sshCount > 0 && <button type="button" className="folder-open-all" aria-label={`Open all ${sshCount} SSH sessions in ${node.path}`} title={`Open all ${sshCount} SSH session${sshCount === 1 ? "" : "s"} (${GROUP_OPEN_CONCURRENCY} at a time)`} disabled={groupRunning} onClick={() => void sessionActionsRef.current.openSessionGroup(node.path, ids)}><Play size={11} /></button>}
                  {sshCount > 1 && <button type="button" className="folder-open-all" aria-label={`Choose sessions to open in ${node.path}`} title="Choose sessions to open" disabled={groupRunning} onClick={() => setGroupPickScope({ path: node.path, ids })}><ListChecks size={11} /></button>}
                  <button type="button" className={`folder-open-all folder-pin ${pinnedGroups.includes(node.path) ? "selected" : ""}`} aria-pressed={pinnedGroups.includes(node.path)} aria-label={`${pinnedGroups.includes(node.path) ? "Remove" : "Add"} ${node.path} ${pinnedGroups.includes(node.path) ? "from" : "to"} favorites`} title={pinnedGroups.includes(node.path) ? "Remove from favorites" : "Add to favorites"} onClick={() => togglePinnedGroup(node.path)}><Star size={11} fill={pinnedGroups.includes(node.path) ? "currentColor" : "none"} /></button>
                  <span>{node.total}</span>
                </div>) });
                for (const web of collapsed ? [] : webByFolder.get(node.path) ?? []) items.push({ key: `web:${web.id}`, height: SESSION_ITEM_HEIGHT, depth: node.depth + 1, node: (
                  <SessionRow id={web.id} name={web.name} detail={new URL(web.url).host} type="WEB" folder={node.path} active={false} favorite={false} tags={[]}
                    onSelect={() => openWebTab(web.url, web.name)} onEdit={() => setEditingWeb(web)}
                    onDuplicate={() => saveWebBookmarks([...webBookmarks, { ...web, id: crypto.randomUUID(), name: `${web.name} copy` }])}
                    onDelete={() => saveWebBookmarks(webBookmarks.filter((item) => item.id !== web.id))} onToggleFavorite={() => undefined} />) });
                for (const session of sessions) items.push({ key: `session:${session.id ?? session.name}`, height: SESSION_ITEM_HEIGHT, depth: node.depth + 1, node: (
                  <SessionRow {...session} onMenu={session.id ? (event) => { event.preventDefault(); event.stopPropagation(); setTreeMenu({ kind: "session", id: session.id ?? "", x: event.clientX, y: event.clientY }); } : undefined} active={session.id === activeSavedId} accent={sessionAccents.get(session.id ?? "")} onSelect={() => {
                    const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                    if (saved) void sessionActionsRef.current.connectSavedSession(saved, true);
                  }} onSftp={session.type === "SSH" && session.id ? () => {
                    const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                    if (saved) void sessionActionsRef.current.connectSavedSession(saved, true).then(() => setActiveView("files"));
                  } : undefined} onEdit={session.id ? () => {
                    const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                    if (saved) editSavedSession(saved);
                  } : undefined} onDuplicate={session.id ? () => {
                    const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                    if (saved) void sessionActionsRef.current.duplicateFromList(saved);
                  } : undefined} onDelete={session.id ? () => {
                    const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                    if (saved) void sessionActionsRef.current.deleteSavedSession(saved);
                  } : undefined} onToggleFavorite={() => void sessionActionsRef.current.toggleFavorite(session)} />) });
              }
              // Favorites already lists these folders in the tree itself.
              const pinned = favoritesOnly ? [] : pinnedGroups.filter((path) => nodes.some((node) => node.path === path));
              return <>
                {pinned.length > 0 && <div className="pinned-groups" aria-label="Pinned groups">{pinned.map((path) => {
                  const ids = sshIdsByFolder.get(path) ?? [];
                  const count = ids.length;
                  return <div key={path} className="pinned-group" onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setTreeMenu({ kind: "folder", path, x: event.clientX, y: event.clientY }); }} style={{ "--folder-hue": groupHue(path) } as CSSProperties}>
                    <button type="button" className="folder-open-all pinned-group-star" aria-label={`Remove ${path} from favorites`} title="Remove from favorites" onClick={() => togglePinnedGroup(path)}><Star size={12} fill="currentColor" /></button><span className="pinned-group-name" title={path}>{path}</span>
                    {count > 0 && <button type="button" className="folder-open-all" aria-label={`Open all ${count} SSH sessions in pinned group ${path}`} title={`Open all ${count} (${GROUP_OPEN_CONCURRENCY} at a time)`} disabled={groupRunning} onClick={() => void sessionActionsRef.current.openSessionGroup(path, ids)}><Play size={11} /></button>}
                    {count > 1 && <button type="button" className="folder-open-all" aria-label={`Choose sessions to open in pinned group ${path}`} title="Choose sessions to open" disabled={groupRunning} onClick={() => setGroupPickScope({ path, ids })}><ListChecks size={11} /></button>}
                    <span className="pinned-group-count">{count}</span>
                  </div>;
                })}</div>}
                <VirtualRows items={items} />
              </>;
            })()}
  </>, [editSavedSession, activeSavedId, collapsedFolders, favoritesOnly, filteredSessions, folderStyles, groupRunning, localSessionCount, pinnedGroups, remoteSessionCount, deferredSearch, sessionAccents, togglePinnedGroup, openWebTab, saveWebBookmarks, visibleWebBookmarks, webBookmarks]);
  const activeTransferCount = transfers.filter((transfer) => !["completed", "cancelled", "failed"].includes(transfer.state)).length;
  const tunnelTab = remoteProtocol === "ssh" && remoteSessionId && activeTerminal ? { terminalId: remoteSessionId, label: activeTerminal.label, connected: terminalStatus === "connected", session: savedSessions.find(({ id }) => id === activeTerminal.savedId) } : null;
  const activeTunnelCount = tunnels.events.filter(isOpen).length;
  const isDesktopTab = remoteProtocol === "rdp" || remoteProtocol === "vnc";
  const listingMatches = remoteListingSessionId === remoteSessionId;
  const visibleSftpStatus = terminalStatus !== "connected" ? "idle" : listingMatches ? sftpStatus : "loading";
  const remoteFiles = remoteFilesVisible && <RemoteFilesView
    docked={sftpDockVisible}
    ftp={isFtp ? activeTerminal?.reopen?.kind === "ftp" && activeTerminal.reopen.request.security === "none" ? "plain" : "encrypted" : undefined}
    entries={visibleSftpStatus === "ready" ? remoteEntries : []}
    path={listingMatches ? remotePath : "."}
    status={visibleSftpStatus}
    error={(!sftpDockVisible ? connectionError : null) ?? (visibleSftpStatus === "error" ? remoteDirectoryError : null)}
    localDropActive={visibleSftpStatus === "ready" && localDropActive}
    transfers={transfers.filter((transfer) => transfer.terminalId === remoteSessionId)}
    onSwitchView={() => setActiveView(sftpDockVisible || filesInTab ? "files" : "terminal")}
    onNavigate={navigateRemote}
    onDownload={startDownload}
    onUpload={startUpload}
    onCreateDirectory={createRemoteDirectory}
    onRename={renameRemote}
    onDelete={deleteRemote}
    onSetPermissions={setRemotePermissions}
    onCopyPath={copyRemotePath}
    onEdit={openRemoteTextFile}
    onOpenExternal={openRemoteExternal}
    onCancelTransfer={cancelTransfer}
    onRetryTransfer={retryTransfer}
  />;

  const renderTerminalPane = useCallback((terminal: WorkspaceTerminal) => {
    const isDesktop = (terminal.remoteProtocol === "rdp" || terminal.remoteProtocol === "vnc") && terminal.remoteDesktopRequest;
    const detached = detachedTabs.includes(terminal.id);
    if (terminal.webUrl) return <WebTabPane key={`${terminal.id}:${terminal.webUrl}`} tabId={terminal.id} url={terminal.webUrl} onError={setConnectionError} />;
    const view = isDesktop ? <RemoteDesktopViewport workspaceId={terminal.id} instanceKey={terminal.instanceKey} request={terminal.remoteDesktopRequest!} onStatusChange={handleTerminalStatus} onNativeTerminalId={handleNativeTerminalId} /> : <TerminalViewport detached={detached} label={terminal.label} theme={terminalTheme} fontFamily={terminalFont} workspaceId={terminal.id} instanceKey={terminal.instanceKey} remoteSessionId={terminal.remoteSessionId} remoteProtocol={terminal.remoteProtocol} localTarget={terminal.localTarget} fontSize={settings.appearance.fontSize} scrollbackLines={settings.terminal.scrollbackLines} cursorBlink={settings.terminal.cursorBlink} copyOnSelect={settings.terminal.copyOnSelect} confirmMultilinePaste={settings.general.confirmMultilinePaste} rightClickPaste={terminalAppearance.rightClickPaste} highlight={terminalAppearance.highlight} onStatusChange={handleTerminalStatus} onNativeTerminalId={handleNativeTerminalId} onInput={handleTerminalInput} onTerminalPaste={handleTerminalPaste} onTerminalReady={handleTerminalReady} onTerminalDisposed={handleTerminalDisposed} onSearchResults={handleSearchResults} onTitleChange={handleTerminalTitle} onBell={handleTerminalBell} />;
    return <>{view}{detached && <div className="detached-overlay"><span>This tab is open in its own window.</span><button type="button" onClick={() => reattachTab(terminal.id)}><ArrowLeftToLine size={16} /> Reattach this tab</button></div>}</>;
  }, [detachedTabs, reattachTab, terminalTheme, terminalFont, handleTerminalPaste, handleNativeTerminalId, handleSearchResults, handleTerminalBell, handleTerminalDisposed, handleTerminalInput, handleTerminalReady, handleTerminalStatus, handleTerminalTitle, settings.appearance.fontSize, settings.general.confirmMultilinePaste, settings.terminal.copyOnSelect, settings.terminal.cursorBlink, settings.terminal.scrollbackLines, terminalAppearance.highlight, terminalAppearance.rightClickPaste]);

  const toolEntries: readonly { id: ToolId; label: string; short: string; hint?: string; icon: typeof Zap; onSelect: () => void }[] = [
    { id: "macros", label: "Macros", short: "Macros", hint: formatShortcut(settings.keyboard.openMacros), icon: Play, onSelect: () => setMacrosOpen(true) },
    { id: "snippets", label: "Snippets", short: "Snippets", icon: ScrollText, onSelect: () => setSnippetsOpen(true) },
    { id: "vault", label: "Credential vault", short: "Vault", icon: KeyRound, onSelect: () => setCredentialsOpen(true) },
    { id: "keygen", label: "SSH key generator", short: "Keygen", icon: KeySquare, onSelect: () => setToolsTab("keygen") },
    { id: "scanner", label: "Network scanner", short: "Scanner", icon: Radar, onSelect: () => setToolsTab("scanner") },
    { id: "wol", label: "Wake-on-LAN", short: "Wake-on-LAN", icon: Power, onSelect: () => setToolsTab("wol") },
    { id: "diagnostics", label: "Network diagnostics", short: "Diagnostics", icon: Activity, onSelect: () => setActiveView("diagnostics") },
    { id: "text", label: "Base64 / hash / text converters", short: "Converters", icon: Binary, onSelect: () => setToolsTab("text") },
    { id: "diff", label: "Text diff", short: "Text diff", icon: GitCompare, onSelect: () => setToolsTab("diff") },
    { id: "audit", label: "Audit history", short: "Audit", icon: History, onSelect: () => setActiveView("audit") },
  ];
  const pinnedToolEntries = pinnedTools.flatMap((id) => toolEntries.filter((entry) => entry.id === id));
  const toolMenuItems: MenuItem[] = toolEntries.map((entry) => ({
    label: entry.label, hint: entry.hint, onSelect: entry.onSelect,
    pinned: pinnedTools.includes(entry.id), onTogglePin: () => togglePinnedToolId(entry.id),
  }));

  if (closing) return <main className={`app-shell shutdown-state theme-${colorTheme}`}><section role="status" aria-live="polite"><LoaderCircle className="spin" size={24} aria-hidden="true" /><h1>Closing MobaRust</h1><p>Closing local terminals and finishing SSH file cleanup before exiting.</p></section></main>;

  return (
    <main className={`app-shell ${sidebarOpen ? "" : "sidebar-collapsed"} ${focusMode ? "focus-mode" : ""} ${railOpen ? "rail-open" : ""} theme-${colorTheme}`} style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties} onClick={() => { if (tabMenu) setTabMenu(null); if (treeMenu) setTreeMenu(null); }}>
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
        <div className="topbar-center">
          <span className="topbar-grille" aria-hidden="true" />
          {!IS_TAURI && <span className="muted">Browser preview</span>}
        </div>
        <div className="topbar-actions">
          <button className="topbar-command" onClick={() => setQuickConnectOpen(true)} title="Quick connect"><Network size={14} /> Quick connect <kbd>{formatShortcut(settings.keyboard.quickConnect)}</kbd></button>
          <button className="topbar-command" onClick={() => setPaletteOpen(true)} title="Command palette"><Command size={14} /> Commands <kbd>{formatShortcut(settings.keyboard.commandPalette)}</kbd></button>
          <MenuButton className="topbar-command" label="Tools" items={toolMenuItems}><Wrench size={14} /> Tools <ChevronDown size={12} /></MenuButton>
          {IS_TAURI && <PublicIpBadge />}
          <button className="theme-toggle" aria-label={`Switch to ${colorTheme === "dark" ? "light" : "dark"} mode`} title={`Switch to ${colorTheme === "dark" ? "light" : "dark"} mode`} disabled={themeSaving} onClick={() => void toggleTheme()}>
            {colorTheme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button className="icon-button" aria-label="Help" title="Help" onClick={() => setHelpOpen(true)}>
            <CircleHelp size={17} strokeWidth={1.7} />
          </button>
          <button className="icon-button" aria-label="Settings" title="Settings" onClick={openSettings}>
            <Settings2 size={17} strokeWidth={1.7} />
          </button>
        </div>
      </header>
      <nav className="ribbon" aria-label="Main toolbar">
        <button type="button" className={`ribbon-item ribbon-sidebar-toggle ${sidebarOpen ? "open" : "closed"}`} onClick={() => setSidebarOpen((open) => !open)} aria-pressed={sidebarOpen} title={sidebarOpen ? "Hide the sessions panel" : "Show the sessions panel"}><span className="ribbon-sidebar-icon">{sidebarOpen ? <PanelLeftClose size={20} /> : <PanelLeftOpen size={20} />}</span><span>Sessions</span></button>
        <button type="button" className="ribbon-item" onClick={() => setQuickConnectOpen(true)}><Network size={20} /><span>New session</span></button>
        <button type="button" className="ribbon-item" onClick={() => startNewTerminal()}><TerminalIcon size={20} /><span>Terminal</span></button>
        {IS_TAURI && <button type="button" className="ribbon-item" onClick={() => openNewSession("web")} title="Save a web page and open it in a browser window"><Globe size={20} /><span>Browser</span></button>}
        <button type="button" className="ribbon-item" onClick={() => openSplit("right")}><PanelRight size={20} /><span>Split</span></button>
        <button type="button" className="ribbon-item" onClick={() => { stopBroadcast(); setBroadcastOpen(true); }}><Radio size={20} /><span>MultiExec</span></button>
        <button type="button" className="ribbon-item" onClick={() => setActiveView("tunnels")}><ExternalLink size={20} /><span>Tunneling</span></button>
        <button type="button" className="ribbon-item" onClick={() => setActiveView("files")}><Download size={20} /><span>SFTP</span></button>
        <MenuButton className="ribbon-item" label="Tools" items={toolMenuItems}><Wrench size={20} /><span>Tools</span></MenuButton>
        {pinnedToolEntries.map((entry) => <button key={entry.id} type="button" className="ribbon-item ribbon-pinned" onClick={entry.onSelect}
          onContextMenu={(event) => { event.preventDefault(); togglePinnedToolId(entry.id); }} title={`${entry.label} (right-click to unpin)`}><entry.icon size={20} /><span>{entry.short}</span></button>)}
        <button type="button" className="ribbon-item" onClick={openSettings}><Settings2 size={20} /><span>Settings</span></button>
        <button type="button" className="ribbon-item" onClick={() => setHelpOpen(true)}><CircleHelp size={20} /><span>Help</span></button>
      </nav>

      <div className="app-body">
        <aside className="sidebar">
          <div className="sidebar-toolbar">
            <button className="sidebar-toggle" onClick={() => setSidebarOpen(false)} aria-label="Collapse sidebar">
              <PanelLeftClose size={16} />
            </button>
            <button className="new-button" onClick={() => startNewTerminal()}>
              <Plus size={15} strokeWidth={2.4} />
              <span>New terminal</span>
              <span className="shortcut">{formatShortcut(settings.keyboard.newTerminal)}</span>
            </button>
            {navigator.platform.includes("Win") && <button className="icon-button new-terminal-menu-button" onClick={openWslTerminalPicker} aria-label="New WSL terminal" title="New WSL terminal">
              <MoreHorizontal size={15} />
            </button>}
          </div>

          <label className="search-box">
            <Search size={15} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search sessions" />
          </label>

          <div className="session-filter" role="group" aria-label="Filter sessions">
            <button type="button" aria-pressed={!favoritesOnly && !recentOnly} onClick={() => { setFavoritesOnly(false); setRecentOnly(false); }}>All</button>
            <button type="button" aria-pressed={favoritesOnly} onClick={() => { setFavoritesOnly(true); setRecentOnly(false); }}>Favorites</button>
            <button type="button" aria-pressed={recentOnly} onClick={() => { setFavoritesOnly(false); setRecentOnly(true); }}>Recent</button>
          </div>

          <div className="session-list" onContextMenu={(event) => { event.preventDefault(); setTreeMenu({ kind: "root", x: event.clientX, y: event.clientY }); }}>
            <div className="list-heading"><span>{recentOnly ? "Recent sessions" : favoritesOnly ? "Favorites" : "Sessions"}</span><MenuButton buttonRef={batchEditorButtonRef} className="session-menu-button" label="Import and manage sessions" items={[
              { label: "Import from PuTTY, MobaXterm…", disabled: !!sessionListError, onSelect: () => setSessionImportOpen(true) },
              { label: "Import OpenSSH config…", disabled: !!sessionListError, onSelect: importOpenSshConfig },
              { label: "Import MobaRust export from file…", disabled: !!sessionListError, onSelect: () => void importSessions("file") },
              { label: "Paste MobaRust export…", disabled: !!sessionListError, onSelect: () => void importSessions("paste") },
              { label: "Export sessions…", disabled: !!sessionListError, onSelect: exportSessions },
              { label: "Edit several sessions…", disabled: !IS_TAURI || !!sessionListError || savedSessions.length === 0, onSelect: () => setBatchEditorOpen(true) },
            ]}>Import <ChevronDown size={12} /></MenuButton></div>
            {sessionListError && <div className="connect-error" role="alert">
              <span>{sessionListError.message}</span>
              <div><button type="button" className="outline-button" onClick={refreshSavedSessions}>Retry</button>{" "}
                {sessionListError.canRestore && <button type="button" className="outline-button" onClick={restoreSessions}>Restore export</button>}</div>
            </div>}
            {sessionTree}
            {!sessionListError && filteredSessions.length === 0 && visibleWebBookmarks.length === 0 && (search || favoritesOnly || recentOnly) && <div className="empty-search">No matching sessions
              {search.trim() && !favoritesOnly && !recentOnly && <button type="button" className="outline-button" onClick={() => { setQuickConnectHost(search.trim()); setQuickConnectOpen(true); }}><Plus size={13} /> Create session for “{search.trim()}”</button>}
            </div>}
            {IS_TAURI && sessionsLoadedRef.current && !sessionListError && savedSessions.every((session) => session.protocol === "LOCAL" && !kubeDetails(session) && !wslDetails(session)) && !search && !favoritesOnly && !recentOnly && <div className="first-run">
              <strong>Add your servers</strong>
              <p>Bring the sessions you already have, or connect to one now.</p>
              <button type="button" className="primary-button" onClick={() => setSessionImportOpen(true)}>Import sessions</button>
              <button type="button" className="outline-button" onClick={importOpenSshConfig}>Import OpenSSH config</button>
              <button type="button" className="outline-button" onClick={() => setQuickConnectOpen(true)}>Connect to a server</button>
            </div>}
          </div>

          <div className="sidebar-resizer" role="separator" aria-orientation="vertical" aria-label="Resize session sidebar" aria-valuemin={200} aria-valuemax={480} aria-valuenow={sidebarWidth} tabIndex={0}
            onPointerDown={(event) => {
              event.preventDefault();
              const startX = event.clientX;
              const startWidth = sidebarWidth;
              let latest = startWidth;
              const move = (moveEvent: PointerEvent) => { latest = clampSidebarWidth(startWidth + moveEvent.clientX - startX); setSidebarWidth(latest); };
              const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); writeUiPref("sidebarWidth", String(latest)); };
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", up);
            }}
            onDoubleClick={() => { setSidebarWidth(260); writeUiPref("sidebarWidth", "260"); }}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const next = clampSidebarWidth(sidebarWidth + (event.key === "ArrowRight" ? 16 : -16));
              setSidebarWidth(next);
              writeUiPref("sidebarWidth", String(next));
            }} />
        </aside>

        <section className="workspace">
          <div className="workspace-messages">
          <UpdateNotice />
          {sessionNotice && <div className={`workspace-notice${typeof sessionNotice === "string" ? "" : " workspace-notice-review"}`} role="status">
            {typeof sessionNotice === "string" ? <CheckCircle2 size={14} /> : <CircleHelp size={14} />}
            <div><span>{typeof sessionNotice === "string" ? sessionNotice : sessionNotice.message}</span>
              {typeof sessionNotice !== "string" && <details><summary>Review import details ({sessionNotice.total})</summary><ul>{sessionNotice.details.map((detail, index) => <li key={`${index}:${detail}`}>{detail}</li>)}</ul>{sessionNotice.total > sessionNotice.details.length && <span>Showing first {sessionNotice.details.length} of {sessionNotice.total} details.</span>}</details>}
            </div>
            <button type="button" className="icon-button" aria-label="Dismiss message" onClick={() => setSessionNotice(null)}><X size={14} /></button>
          </div>}
          </div>

          <div className="workspace-grid" id="workspace-view-panel" role="tabpanel" aria-labelledby={`workspace-tab-${activeView}`} tabIndex={0}>
            <div className="main-column">
              <div className="view-tabs" role="tablist" aria-label="Workspace views">
                <button type="button" id="workspace-tab-terminal" aria-controls="workspace-view-panel" tabIndex={activeView === "terminal" ? 0 : -1} className={activeView === "terminal" ? "selected" : ""} onClick={() => setActiveView("terminal")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "terminal"}><TerminalIcon size={15} /> Terminal</button>
                <button type="button" id="workspace-tab-files" aria-controls="workspace-view-panel" tabIndex={activeView === "files" ? 0 : -1} className={activeView === "files" ? "selected" : ""} onClick={() => setActiveView("files")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "files"}><Folder size={15} /> Files</button>
                <button type="button" id="workspace-tab-tunnels" aria-controls="workspace-view-panel" tabIndex={activeView === "tunnels" ? 0 : -1} className={activeView === "tunnels" ? "selected" : ""} onClick={() => setActiveView("tunnels")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "tunnels"}><Network size={15} /> Tunnels{activeTunnelCount > 0 && <span className="tab-badge">{activeTunnelCount}</span>}</button>
                {remoteSessionId && remoteProtocol === "ssh" && <button type="button" id="workspace-tab-monitor" aria-controls="workspace-view-panel" tabIndex={activeView === "monitor" ? 0 : -1} className={activeView === "monitor" ? "selected" : ""} onClick={() => setActiveView("monitor")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "monitor"}><Gauge size={15} /> Monitor</button>}
                {activeView === "diagnostics" && <button type="button" id="workspace-tab-diagnostics" aria-controls="workspace-view-panel" tabIndex={activeView === "diagnostics" ? 0 : -1} className={activeView === "diagnostics" ? "selected" : ""} onClick={() => setActiveView("diagnostics")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "diagnostics"}><Activity size={15} /> Diagnostics</button>}
                <button type="button" id="workspace-tab-transfers" aria-controls="workspace-view-panel" tabIndex={activeView === "transfers" ? 0 : -1} className={activeView === "transfers" ? "selected" : ""} onClick={() => setActiveView("transfers")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "transfers"}><ArrowDownToLine size={15} /> Transfers{activeTransferCount > 0 && <span className="tab-badge">{activeTransferCount}</span>}</button>
                {activeView === "audit" && <button type="button" id="workspace-tab-audit" aria-controls="workspace-view-panel" tabIndex={activeView === "audit" ? 0 : -1} className={activeView === "audit" ? "selected" : ""} onClick={() => setActiveView("audit")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "audit"}><History size={15} /> Audit</button>}
              </div>

              <section hidden={activeView !== "terminal"} className="terminal-card" aria-label="Terminal workspace">
                  <div className="terminal-toolbar">
                    <div className="terminal-tab-strip" role="group" aria-label="Terminal sessions">{terminalTabs.map((terminal) => {
                      const selected = terminal.id === selectedTerminalId;
                      const accent = tabColors[terminal.id] ?? sessionAccentOptions[sessionAccents.get(terminal.savedId ?? terminal.profileId ?? "") ?? "default"].hue ?? terminal.hue;
                      const pinned = pinnedTabs.includes(terminal.id);
                      return (
                        <div key={terminal.id} data-tab-id={terminal.id} onPointerDown={(event) => startTabDrag(event, terminal.id)} className={`terminal-tab ${selected ? "selected" : ""}${pinned ? " pinned" : ""}${tabDrop?.id === terminal.id ? (tabDrop.after ? " drop-after" : " drop-before") : ""}`} style={accent ? { "--tab-hue": accent } as CSSProperties : undefined} title={terminal.remoteHost ? `${terminal.label} · ${terminal.remoteHost}` : terminal.label}
                          onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); closeTerminal(terminal.id); } }}
                          onContextMenu={(event) => { event.preventDefault(); setTabMenu({ id: terminal.id, x: event.clientX, y: event.clientY }); }}>
                          <button type="button" className="terminal-tab-select" aria-pressed={selected} onClick={(event) => { if (event.detail === 0) showTerminalTab(terminal.id); }}>
                            <span className={`terminal-tab-dot terminal-tab-dot-${terminal.status}`} />
                            <span>{terminal.label}</span>
                            <span className="terminal-tab-meta">{terminal.status === "connected" && terminal.remoteProtocol === "ssh" ? null : terminal.status === "connected" ? terminal.webUrl ? "WEB" : terminal.remoteProtocol ?? (kubeconfigOfTab(terminal.localTarget.environment) ? "K8S" : localShellLabel(terminal.localTarget) ?? "local") : terminal.status}</span>
                          </button>
                          {selected && <span className="terminal-tab-notch" aria-hidden="true" />}
                          {pinned ? <button type="button" className="terminal-tab-close" aria-label={`Unpin ${terminal.label}`} title="Unpin tab" onClick={() => togglePinTab(terminal.id)}><Pin size={12} /></button>
                            : <button type="button" className="terminal-tab-close" aria-label={`Close ${terminal.label}`} title={`Close ${terminal.label}`} onClick={() => closeTerminal(terminal.id)}><X size={13} /></button>}
                        </div>
                      );
                    })}{connectingTabs.map((tab) => <div key={`connecting-${tab.id}`} className="terminal-tab terminal-tab-connecting" role="status"><span className="terminal-tab-dot terminal-tab-dot-starting" /><span>{tab.label}</span><span className="terminal-tab-meta">connecting…</span></div>)}</div>
                  <div className="terminal-toolbar-actions">{kubeconfig && <KubeSwitcher key={selectedTerminalId} kubeconfig={kubeconfig} onClosed={() => window.requestAnimationFrame(() => requestTerminalFocus(selectedTerminalId))} />}{hasSshSession && !focusMode && !broadcastEnabled && <button type="button" className="sftp-dock-toggle" aria-label="Files beside terminal" aria-pressed={sftpDockOpen} title="Files beside terminal" onClick={toggleSftpDock}><FolderOpen size={14} /> Files</button>}<button type="button" className={`terminal-broadcast-button ${broadcastEnabled ? "active" : ""}`} aria-label="Configure broadcast input" title="Configure broadcast input" onClick={() => { stopBroadcast(); setBroadcastOpen(true); }}><Radio size={14} /> {activeBroadcastTargets ? `${activeBroadcastTargets.length} targets` : "Broadcast"}</button><button type="button" className="terminal-new-tab" aria-label="New terminal tab" title="New terminal tab" onClick={() => startNewTerminal()}><Plus size={14} /></button><button type="button" aria-label="Split terminal right" title="Split right" onClick={() => openSplit("right")}><PanelRight size={14} /></button><button type="button" aria-label="Split terminal down" title="Split down" onClick={() => openSplit("down")}><PanelBottom size={14} /></button><button type="button" aria-label={focusMode ? "Exit focus mode" : "Maximize terminal"} aria-pressed={focusMode} title={`${focusMode ? "Restore layout" : "Maximize terminal"} (${formatShortcut("Mod+Shift+Enter")})`} onClick={() => setFocusMode((current) => !current)}>{focusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button><MenuButton label="More terminal actions" items={[
                    { label: "Find in terminal", hint: formatShortcut("Mod+F"), disabled: isDesktopTab, onSelect: () => setTerminalSearchOpen(true) },
                    { label: "Copy selection", disabled: isDesktopTab, onSelect: () => void copyTerminalSelection() },
                    { label: "Clear scrollback", disabled: isDesktopTab, onSelect: clearTerminalScrollback },
                    { label: macroRecording ? "Stop macro recording" : "Record a macro", disabled: isDesktopTab, onSelect: macroRecording ? stopMacroRecording : startMacroRecording },
                    { label: "Reopen closed tab", hint: formatShortcut("Mod+Shift+T"), disabled: closedTabs.length === 0, onSelect: reopenClosedTerminal },
                    { label: railOpen ? "Hide session details" : "Show session details", onSelect: () => setRailOpen((current) => { writeUiPref("railOpen", current ? "0" : "1"); return !current; }) },
                    { label: "Terminal settings…", onSelect: openSettings },
                  ]}><MoreHorizontal size={16} /></MenuButton></div>
                  </div>
                  {terminalSearchOpen && <div className="terminal-search-bar" role="search"><Search size={14} /><input autoFocus value={terminalSearchQuery} onChange={(event) => setTerminalSearchQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); closeTerminalSearch(); } if (event.key === "Enter") { event.preventDefault(); findTerminalMatch(event.shiftKey ? "previous" : "next"); } }} placeholder="Find in terminal" aria-label="Find in terminal" /><span>{terminalSearchResult.resultCount > 0 ? `${terminalSearchResult.resultIndex + 1}/${terminalSearchResult.resultCount}` : terminalSearchQuery ? "No match" : "Search"}</span><label><input type="checkbox" checked={terminalSearchCaseSensitive} onChange={(event) => setTerminalSearchCaseSensitive(event.target.checked)} /> Aa</label><button type="button" aria-label="Previous terminal match" title="Previous match" onClick={() => findTerminalMatch("previous")} disabled={!terminalSearchQuery}><ArrowUpFromLine size={13} /></button><button type="button" aria-label="Next terminal match" title="Next match" onClick={() => findTerminalMatch("next")} disabled={!terminalSearchQuery}><ArrowDownToLine size={13} /></button><button type="button" aria-label="Close terminal search" title="Close search" onClick={closeTerminalSearch}><X size={14} /></button></div>}
                  {macroRecording && <div className="macro-recording-banner" role="alert"><Radio size={15} /><div><strong>RECORDING INPUT · {macroRecording.terminalLabel}</strong><span>Only terminal input is captured locally. Do not type passwords, tokens, or private keys.</span></div><button type="button" className="danger-button" onClick={stopMacroRecording}><Square size={13} /> Stop recording</button></div>}
                  {activeBroadcastTargets && <div className="broadcast-banner" role="alert">
                    <ShieldAlert size={15} />
                    <div><strong>{broadcastPaused ? "BROADCAST INPUT PAUSED" : "BROADCAST INPUT ACTIVE"}</strong><span>{broadcastPaused ? "Stop broadcast and check each terminal before enabling it again." : `Typing in a marked pane sends to all ${activeBroadcastTargets.length} selected`}</span></div>
                    <button type="button" className="danger-button" onClick={() => { stopBroadcast(); requestTerminalFocus(activeTerminalId); }}><Square size={13} /> Stop broadcast <kbd>Esc</kbd></button>
                  </div>}
                  {macroRun && <div className="macro-run-banner" role="status"><LoaderCircle className="spin" size={15} /><div><strong>MACRO RUNNING · {macroRun.title}</strong><span>Step {macroRun.step}/{macroRun.total} · {macroRun.targets.join(", ")}</span></div><button type="button" className="danger-button" onClick={cancelMacro}><Square size={13} /> Cancel macro <kbd>Esc</kbd></button></div>}
                  {groupRun && <div className="group-run-panel" role="status" aria-live="polite">
                    <div className="group-run-heading">
                      {groupRun.running ? <LoaderCircle className="spin" size={14} /> : <CheckCircle2 size={14} />}
                      <strong>{groupRun.folder}</strong>
                      <span>{groupRun.items.filter((item) => item.status === "connected").length}/{groupRun.items.length} connected{groupRun.items.some((item) => item.status === "failed") ? ` · ${groupRun.items.filter((item) => item.status === "failed").length} failed` : ""}{groupRun.items.some((item) => item.status === "cancelled") ? ` · ${groupRun.items.filter((item) => item.status === "cancelled").length} cancelled` : ""}</span>
                      <span className="terminal-status-spacer" />
                      {groupRun.running ? <button type="button" className="outline-button" onClick={() => { groupCancelRef.current = true; }}><Square size={12} /> Cancel queued</button> : <>
                        {groupRun.items.some((item) => item.status === "failed" || item.status === "cancelled") && <button type="button" className="outline-button" onClick={() => void openSessionGroup(groupRun.folder, groupRun.items.filter((item) => item.status === "failed" || item.status === "cancelled").map((item) => item.id))}><RefreshCw size={12} /> Retry failed</button>}
                        <button type="button" className="outline-button" aria-label="Dismiss group progress" onClick={() => setGroupRun(null)}><X size={12} /></button>
                      </>}
                    </div>
                    <ul>{groupRun.items.map((item) => <li key={item.id} className={`group-run-${item.status}`} title={item.error?.message}><span className={`terminal-tab-dot terminal-tab-dot-${item.status === "connected" ? "connected" : item.status === "failed" ? "error" : item.status === "connecting" ? "starting" : "closed"}`} />{item.name}{item.status !== "connected" && <small>{item.status}</small>}</li>)}</ul>
                  </div>}
                  <div className="terminal-workspace-content">
                    {sftpDockVisible && <SftpDock panelRef={sftpDockRef}>{remoteFiles}</SftpDock>}
                    {terminalTabs.length === 0 && <div className="terminal-empty">
                      <strong>No terminal open</strong>
                      <div>
                        <button type="button" className="primary-button" onClick={() => startNewTerminal()}><TerminalIcon size={14} /> New terminal <kbd>{formatShortcut(settings.keyboard.newTerminal)}</kbd></button>
                        <button type="button" className="outline-button" onClick={() => setQuickConnectOpen(true)}><Network size={14} /> Quick connect <kbd>{formatShortcut(settings.keyboard.quickConnect)}</kbd></button>
                        {closedTabs.length > 0 && <button type="button" className="outline-button" onClick={reopenClosedTerminal}><RefreshCw size={14} /> Reopen closed tab <kbd>{formatShortcut("Mod+Shift+T")}</kbd></button>}
                      </div>
                    </div>}
                    <div className={`terminal-frame terminal-tabs-frame ${terminalLayout.kind === "split" ? "terminal-frame-has-layout" : "terminal-frame-single"}`}><TerminalLayoutView node={terminalLayout} terminals={terminalTabs} background={terminalTheme.background} broadcastTargets={activeBroadcastTargets} broadcastPaused={broadcastPaused} configuringBroadcast={broadcastOpen} renderPane={(terminal) => terminal.remoteProtocol === "ftp" && terminal.remoteSessionId ? <FtpPane workspaceId={terminal.id} sessionId={terminal.remoteSessionId} host={terminal.label} onNativeTerminalId={handleNativeTerminalId} onStatusChange={handleTerminalStatus}>{filesInTab && terminal.id === selectedTerminalId && remoteFiles}</FtpPane> : renderTerminalPane(terminal)} onFocus={broadcastEnabled ? setBroadcastFocusId : setActiveTerminalId} onPaneClick={(id) => terminalInstancesRef.current.get(id)?.terminal.focus()} onPaneMenu={(id, x, y) => setTabMenu({ id, x, y, inTerminal: true })} onStartResize={beginSplitResize} onAdjustResize={adjustSplitRatio} onResetResize={resetSplitRatio} /></div>
                  </div>
                  <div className="terminal-statusbar"><span><span className="status-square" /> {activeTerminal ? terminalStatus : "no terminal"}</span><span>{!activeTerminal ? null : remoteProtocol ? `${remoteProtocol} transport` : "local process"}</span><span>{settings.appearance.fontSize}px</span><span className="terminal-status-spacer" />{remoteProtocol === "ssh" && remoteSessionId && <MonitorBarToggle on={monitorBar} onChange={(on) => { setMonitorBar(on); writeUiPref("monitorBar", on ? "1" : "0"); }} />}{remoteProtocol === "telnet" && remoteSessionId && (terminalStatus === "reconnecting" || terminalStatus === "error") && <button type="button" className="terminal-status-action" onClick={() => void reconnectTelnet()}><RefreshCw size={12} /> Reconnect Telnet</button>}{remoteProtocol === "serial" && remoteSessionId && (terminalStatus === "reconnecting" || terminalStatus === "error") && <button type="button" className="terminal-status-action" onClick={() => void reconnectSerial()}><RefreshCw size={12} /> Reconnect serial</button>}<span>v{appVersion}</span></div>
                  {monitorBar && remoteProtocol === "ssh" && remoteSessionId && <MonitorStrip key={remoteSessionId} snapshot={remoteMonitor} />}
              </section>
              {activeView === "files" && (hasSshSession || isFtp) ? (
                remoteFiles
              ) : activeView === "tunnels" ? (
                <TunnelsView manager={tunnels} saved={settings.tunnels ?? []} sessions={savedSessions} tab={tunnelTab} tools={{ formatBytes, copyText: writeClipboardText }}
                  labelOf={(id) => terminalTabs.find((tab) => tab.remoteSessionId === id)?.label}
                  onNew={() => { if (tunnelTab) setTunnelDraft(tunnelTab); }} onNewSaved={(saved) => setTunnelDraft({ saved })} onEditSession={editSavedSession} onDelete={(tunnel) => void deleteTunnel(tunnel)} />
              ) : activeView === "monitor" && remoteSessionId && remoteProtocol === "ssh" ? (
                <RemoteMonitorView snapshot={remoteMonitor} status={remoteMonitorStatus} error={remoteMonitorError} live={remoteMonitorLive} intervalSeconds={remoteMonitorIntervalSeconds} onLiveChange={setRemoteMonitorLive} onIntervalChange={setRemoteMonitorIntervalSeconds} onRefresh={() => void collectRemoteMonitor()} />
              ) : activeView === "transfers" ? (
                <TransferManagerView transfers={transfers} onCancelTransfer={cancelTransfer} onRetryTransfer={retryTransfer} />
              ) : activeView === "audit" ? (
                <AuditHistoryView events={auditEvents} onClear={() => void clearAudit()} />
              ) : activeView === "diagnostics" ? (
                <NetworkDiagnosticsView host={networkHost} port={networkPort} timeout={networkTimeout} status={networkStatus} addresses={networkAddresses} result={networkResult} fingerprint={networkFingerprint} error={networkError} scanId={networkScanId} scanStatus={networkScanStatus} scanStart={networkScanStart} scanEnd={networkScanEnd} scanConcurrency={networkScanConcurrency} scanScanned={networkScanScanned} scanTotal={networkScanTotal} scanResults={networkScanResults} diagnosticKind={networkDiagnosticKind} diagnosticStatus={networkDiagnosticStatus} pingResult={networkPingResult} tracerouteResult={networkTracerouteResult} traceMaxHops={networkTraceMaxHops} onHostChange={setNetworkHost} onPortChange={setNetworkPort} onTimeoutChange={setNetworkTimeout} onTraceMaxHopsChange={setNetworkTraceMaxHops} onResolve={resolveNetworkHost} onCheckTcp={checkNetworkTcp} onInspectFingerprint={inspectNetworkHostKey} onPing={startNetworkPing} onTraceroute={startNetworkTraceroute} onCancelDiagnostic={cancelNetworkDiagnostic} onScanStartChange={setNetworkScanStart} onScanEndChange={setNetworkScanEnd} onScanConcurrencyChange={setNetworkScanConcurrency} onStartScan={startNetworkScan} onCancelScan={cancelNetworkScan} />
              ) : activeView === "terminal" ? null : (
                <EmptyProtocolView view={activeView} onAction={() => setQuickConnectOpen(true)} />
              )}

            </div>

            {railOpen && <aside className="right-rail">
              <div className="rail-heading"><span>Session brief</span><button aria-label="Close session brief" title="Close" onClick={() => { setRailOpen(false); writeUiPref("railOpen", "0"); }}><X size={15} /></button></div>
                <div className="machine-card">
                <div className="machine-icon"><Server size={18} /></div>
                <div><div className="machine-name">{remoteHost ?? "This computer"}</div><div className="machine-detail">{remoteHost ? (remoteProtocol === "telnet" ? "Telnet · unencrypted" : remoteProtocol === "ftp" ? "FTP · files only" : remoteProtocol === "mosh" ? "Mosh · started over SSH" : remoteProtocol === "serial" ? "Serial · device" : remoteProtocol === "rdp" ? "RDP · isolated helper" : remoteProtocol === "vnc" ? "VNC · isolated helper" : "SSH · verified transport") : "Local terminal"}</div></div>
                <span className={`machine-live machine-state-${terminalStatus}`}>{terminalStatus === "connected" ? "LIVE" : terminalStatus.toUpperCase()}</span>
              </div>
              <div className="rail-group"><div className="rail-label">Runtime</div><Metric label="Surface" value={remoteProtocol === "ftp" ? "file manager" : remoteProtocol === "rdp" || remoteProtocol === "vnc" ? "remote desktop" : remoteHost ? "remote shell" : localShellLabel(activeTerminal?.localTarget) ?? "Local shell"} /><Metric label="Renderer" value={remoteProtocol === "ftp" ? "none" : remoteProtocol === "rdp" || remoteProtocol === "vnc" ? "RGBA framebuffer" : "xterm-256color"} /><Metric label="Process" value={terminalStatus === "connected" ? "running" : "idle"} /></div>

              <div className="rail-callout"><div className="callout-icon"><Network size={15} /></div><div><strong>{remoteHost && terminalStatus !== "connected" ? `${remoteProtocol?.toUpperCase()} ${terminalStatus}` : remoteProtocol === "telnet" ? "Telnet transport active" : remoteProtocol === "ftp" ? "FTP session open" : remoteProtocol === "mosh" ? "Mosh session open" : remoteProtocol === "serial" ? "Serial transport active" : remoteProtocol === "rdp" ? "RDP helper active" : remoteProtocol === "vnc" ? "VNC helper active" : remoteHost ? "SSH transport active" : "Connect securely"}</strong><p>{remoteHost && terminalStatus !== "connected" ? "Transport is not connected. Reopen the saved session or use Quick connect to try again." : remoteProtocol === "telnet" ? "This legacy terminal is unencrypted; use SSH for protected administration." : remoteProtocol === "ftp" ? "FTP moves files only; there is no terminal in this tab." : remoteProtocol === "mosh" ? "Mosh keeps the terminal alive when the network changes; it was started over a verified SSH login." : remoteProtocol === "serial" ? "Serial traffic depends on the connected hardware; MobaRust does not add encryption." : remoteProtocol === "rdp" ? "The remote desktop is isolated behind the native helper boundary; certificate and gateway options remain explicit." : remoteProtocol === "vnc" ? "The VNC framebuffer and input stay in the native helper boundary; legacy VNC transport is not SSH-level encryption." : remoteHost ? "Host-key verification and native PTY negotiation are active for this shell." : "Known-host verification and PTY negotiation are ready for a real SSH connection."}</p><button onClick={() => setQuickConnectOpen(true)}>{remoteHost ? "Open another session" : "Quick connect"} <ExternalLink size={12} /></button></div></div>
            </aside>}
          </div>

        </section>
      </div>

      {paletteOpen && <CommandPalette keyboard={settings.keyboard} actions={[
        { label: "Split right", hint: formatShortcut(settings.keyboard.splitRight), icon: PanelRight, run: () => openSplit("right") },
        { label: "Split down", hint: formatShortcut(settings.keyboard.splitDown), icon: PanelRight, run: () => openSplit("down") },
        { label: "Rename tab", hint: formatShortcut("Mod+Shift+R"), icon: TerminalIcon, run: () => window.setTimeout(() => void renameTerminal(selectedTerminalId)) },
        { label: "Close tab", hint: formatShortcut(settings.keyboard.closeTab), icon: X, run: () => closeTerminal(selectedTerminalId) },
        { label: "Reopen closed tab", hint: formatShortcut("Mod+Shift+T"), icon: RefreshCw, run: reopenClosedTerminal },
        ...(IS_TAURI ? [{ label: "Add a Kubernetes session", hint: "kubeconfig", icon: ShipWheel, run: () => openNewSession("kubernetes") }] : []),
        { label: "Broadcast input", hint: formatShortcut("Mod+Shift+D"), icon: Radio, run: () => { stopBroadcast(); setBroadcastOpen(true); } },
      ]} sessions={savedSessions.map((session) => ({ label: session.name, hint: kubeDetails(session) ? "Kubernetes" : wslDetails(session) ? "WSL" : session.protocol, icon: kubeDetails(session) ? ShipWheel : session.protocol === "LOCAL" ? TerminalIcon : Server, run: () => void connectSavedSession(session, true) }))} onClose={() => setPaletteOpen(false)} onNewTerminal={() => startNewTerminal()} onNewShell={startExplicitShell} onNewWslTerminal={openWslTerminalPicker} onQuickConnect={() => { setQuickConnectOpen(true); setPaletteOpen(false); }} onOpenFiles={openSftpView} onOpenSettings={() => { openSettings(); setPaletteOpen(false); }} onOpenCredentials={() => { setCredentialsOpen(true); setPaletteOpen(false); }} onOpenSnippets={() => { setSnippetsOpen(true); setPaletteOpen(false); }} onOpenMacros={() => { setMacrosOpen(true); setPaletteOpen(false); }} onOpenAudit={() => { setActiveView("audit"); setPaletteOpen(false); }} onToggleSidebar={() => { setSidebarOpen((open) => !open); setPaletteOpen(false); }} onFocusPane={focusPane} onSaveTerminalOutput={() => void saveTerminalOutput()} />}
      {toolsTab && <ToolsModal initialTab={toolsTab} onClose={() => setToolsTab(null)} onConnectHost={(host) => { setQuickConnectHost(host); setQuickConnectOpen(true); }} onOpenDiagnostics={() => setActiveView("diagnostics")} />}
      {helpOpen && <HelpModal keyboard={settings.keyboard} onClose={() => setHelpOpen(false)} />}
      {editingWeb && <WebSessionDialog bookmark={editingWeb} folders={[...new Set([...savedSessions.map((item) => item.folder).filter(Boolean), ...webBookmarks.map((item) => item.folder ?? "")].filter(Boolean))] as string[]} onSave={(next) => { saveWebBookmarks(webBookmarks.map((item) => item.id === next.id ? next : item)); setEditingWeb(null); }} onClose={() => setEditingWeb(null)} />}
      {quickConnectOpen && <QuickConnectDialog initialHost={quickConnectHost} error={connectionError} allowBrowser={IS_TAURI} startType={quickConnectType} onSwitchType={openNewSession} onOpenWeb={(url, title) => { openWebTab(url, title); setQuickConnectOpen(false); setQuickConnectType("ssh"); }} onClose={() => { setQuickConnectOpen(false); setQuickConnectType("ssh"); setQuickConnectHost(""); setConnectionError(null); }} onConnectFtp={(request) => void connectFtp(request)} onConnectSsh={connectNewSsh} onConnectTelnet={connectTelnet} onConnectSerial={connectSerial} onConnectRemoteDesktop={connectRemoteDesktop} />}
      {tunnelDraft && <TunnelEditor draft={tunnelDraft} tunnels={settings.tunnels ?? []} sessions={savedSessions} onStart={startForward} onSave={saveTunnel} onClose={() => setTunnelDraft(null)} />}
      {wslTerminalOpen && <WslTerminalDialog onClose={() => setWslTerminalOpen(false)} onSelect={startWslTerminal} />}
      {wslDialog && (() => {
        const editing = wslDialog === "new" ? null : wslDialog;
        const details = editing && wslDetails(editing);
        return <WslSessionDialog editing={editing && details ? { ...details, name: editing.name, folder: editing.folder ?? "", startDirectory: editing.startup_directory ?? "" } : undefined} folders={[...new Set(savedSessions.flatMap((item) => item.folder ? [item.folder] : []))]} typeBar={editing ? undefined : <SessionTypeBar value="wsl" desktop={IS_TAURI} onChange={openNewSession} />} onSave={saveWslSession} onClose={() => setWslDialog(null)} />;
      })()}
      {kubeDialog && (() => {
        const editing = kubeDialog === "new" ? null : kubeDialog;
        const details = editing && kubeDetails(editing);
        return <KubeSessionDialog editing={editing && details ? { ...details, name: editing.name, folder: editing.folder ?? "" } : undefined} folders={[...new Set(savedSessions.flatMap((item) => item.folder ? [item.folder] : []))]} typeBar={editing ? undefined : <SessionTypeBar value="kubernetes" desktop={IS_TAURI} onChange={openNewSession} />} added={savedSessions.flatMap((item) => kubeDetails(item)?.path ?? [])} onSave={saveKubeSessions} onClose={() => setKubeDialog(null)} />;
      })()}
      {editingSession && <SessionEditor session={editingSession} savedAccent={sessionAccents.get(editingSession.id) ?? "default"} savedRunWithoutAsking={startupPreapproved(editingSession.id, editingSession.startup_command)} onClose={() => setEditingSession(null)} onSave={saveEditedSession} onDuplicate={duplicateSavedSession} />}
      {exportOpen && <ExportSessionsDialog onCancel={() => setExportOpen(false)} onExport={(choice) => void runExport(choice)} />}
      {credentialAsk && <CredentialPromptDialog spec={credentialAsk.spec}
        onSubmit={(answer) => { credentialAsk.resolve(answer); setCredentialAsk(null); }}
        onCancel={() => { credentialAsk.resolve(null); setCredentialAsk(null); }} />}
      {connectionError && !credentialAsk && connectFailures.length === 0 && !quickConnectOpen && activeView !== "files" && <ErrorDialog message={connectionError} onClose={() => setConnectionError(null)} />}
      {connectFailures.length > 0 && <ConnectFailureDialog key={connectFailures[0].id} failure={connectFailures[0]} queued={connectFailures.length - 1}
        onClose={() => setConnectFailures((current) => current.slice(1))}
        onPassword={connectFailures[0].kind === "agent" && failedAttemptsRef.current.has(connectFailures[0].id) ? () => {
          const attempt = failedAttemptsRef.current.get(connectFailures[0].id);
          setConnectFailures((current) => current.slice(1));
          if (attempt) void connectSsh({ ...attempt.request, auth: { method: "keyboardInteractivePrompt" } }, false, attempt.label, attempt.origin);
        } : undefined}
        onEdit={(() => {
          const saved = savedSessions.find((item) => item.id === connectFailures[0].savedId);
          return saved ? () => { setConnectFailures([]); editSavedSession(saved); } : undefined;
        })()} />}
      {editingFolder && <FolderEditModal key={editingFolder} path={editingFolder} name={editingFolder.split("/").pop() ?? editingFolder} renamable={editingFolder !== "Unfiled"} style={folderStyles[editingFolder] ?? {}} onClose={() => setEditingFolder(null)} onSave={(result) => applyFolderEdit(editingFolder, result)} />}
      {batchEditorOpen && <SessionBatchEditor sessions={savedSessions} onClose={closeBatchEditor} onSave={applyBatchSessionEdit} />}
      {settingsOpen && <SettingsModal settings={settings} colorTheme={colorTheme} terminalAppearance={terminalAppearance} error={settingsError} portableVaultStatus={portableVaultStatus} onClose={() => setSettingsOpen(false)} onSave={saveSettings} onReset={resetSettings} onExport={exportSettings} onImport={importSettings} onExportDiagnostics={exportDiagnostics} onPortableCreate={createPortableVault} onPortableUnlock={unlockPortableVault} onPortableLock={lockPortableVault} />}
      {credentialsOpen && <CredentialVaultModal portableVaultStatus={portableVaultStatus} onClose={() => setCredentialsOpen(false)} onSave={saveCredential} onDelete={deleteCredential} onPortableSave={savePortableCredential} onPortableDelete={deletePortableCredential} />}
      {editorDocs.length > 0 && <RemoteEditorWorkspace docs={editorDocs} activeId={activeEditorId ?? editorDocs[0].id} quitBlocked={remoteEditorQuitBlocked} onActivate={setActiveEditorId} onCloseDoc={closeEditorDoc} onCloseAll={closeAllEditors} onOpenPath={openEditorPath} onReload={reloadRemoteTextFile} onSave={saveRemoteTextFile} onSaveAs={saveRemoteTextFileAs} />}
      {snippetsOpen && <SnippetsModal snippets={snippets} onClose={() => setSnippetsOpen(false)} onSave={saveSnippet} onDelete={deleteSnippet} onCopy={copySnippet} />}
      {macrosOpen && <MacrosModal key={recordedMacroDraft?.id ?? "macros"} initialDraft={recordedMacroDraft ?? undefined} macros={macros} terminals={terminalTabs} savedSessions={savedSessions} onClose={() => { setMacrosOpen(false); setRecordedMacroDraft(null); }} onSave={saveMacro} onDelete={deleteMacro} onRun={runMacro} />}
      {treeMenu && <div className="tab-context-menu" role="menu" ref={(menu) => { if (menu) { menu.style.left = `${Math.max(8, Math.min(treeMenu.x, window.innerWidth - menu.offsetWidth - 8))}px`; menu.style.top = `${Math.max(8, Math.min(treeMenu.y, window.innerHeight - menu.offsetHeight - 8))}px`; } }} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setTreeMenu(null); } }}>
        {(() => {
          const close = () => setTreeMenu(null);
          const target = treeMenu.kind === "session" ? savedSessions.find((item) => item.id === treeMenu.id) : undefined;
          const item = (label: string, run: () => void, danger = false, disabled = false) => <button type="button" role="menuitem" className={danger ? "danger" : undefined} disabled={disabled} onClick={() => { close(); run(); }}>{label}</button>;
          if (treeMenu.kind === "session") {
            if (!target) return null;
            return <>
              {item("Connect", () => void connectSavedSession(target, true))}
              {item("Edit session", () => editSavedSession(target))}
              {item("Duplicate session", () => void duplicateSavedSession(target))}
              {item("Delete session", () => void deleteSavedSession(target), true)}
            </>;
          }
          if (treeMenu.kind === "folder") {
            const path = treeMenu.path;
            return <>
              {item("New session here", () => setQuickConnectOpen(true))}
              {item("Edit folder", () => setEditingFolder(path))}
              {item(pinnedGroups.includes(path) ? "Remove from favorites" : "Add to favorites", () => togglePinnedGroup(path))}
              {item("Delete folder", () => void deleteFolder(path), true)}
            </>;
          }
          return <>
            {item("New session", () => setQuickConnectOpen(true))}
            {item("Import sessions from PuTTY, SecureCRT, MobaXterm…", () => setSessionImportOpen(true))}
            {item("Import sessions from file…", () => void importSessions("file"))}
            {item("Paste sessions export…", () => void importSessions("paste"))}
            {item("Export all sessions to file…", () => exportSessions(), false, savedSessions.length === 0)}
            {item("Clear saved sessions…", () => void clearSavedSessions(), true, savedSessions.length === 0)}
          </>;
        })()}
      </div>}
      {terminalMenu && (() => {
        const instance = terminalInstancesRef.current.get(terminalMenu.id);
        const id = terminalMenu.id;
        return <TerminalContextMenu x={terminalMenu.x} y={terminalMenu.y} onClose={() => { setTerminalMenu(null); requestTerminalFocus(id); }} actions={{
          hasSelection: Boolean(instance?.terminal.hasSelection()),
          canSave: IS_TAURI && Boolean(instance),
          syntax: terminalAppearance.highlight.mode,
          copy: () => void copyTerminalSelection(),
          copyAll: () => { const text = instance ? terminalBufferText(instance.terminal.buffer.active) : ""; if (text) void navigator.clipboard?.writeText(text).then(() => setSessionNotice("Whole terminal buffer copied.")).catch(() => setConnectionError("Clipboard access was denied.")); else setSessionNotice("This terminal has no text to copy."); },
          paste: () => void handleTerminalPaste(id, nativeTerminalIdsRef.current.get(id) ?? null, readClipboardText, settings.general.confirmMultilinePaste),
          selectAll: () => instance?.terminal.selectAll(),
          find: () => setTerminalSearchOpen(true),
          fontLarger: () => adjustTerminalFontSize("increase"),
          fontSmaller: () => adjustTerminalFontSize("decrease"),
          fontReset: () => adjustTerminalFontSize("reset"),
          clearScrollback: clearTerminalScrollback,
          scrollTop: () => instance?.terminal.scrollToTop(),
          scrollBottom: () => instance?.terminal.scrollToBottom(),
          setSyntax: chooseTerminalSyntax,
          copyOnSelect: settings.terminal.copyOnSelect,
          toggleCopyOnSelect: () => void toggleCopyOnSelect(),
          rightClickPaste: terminalAppearance.rightClickPaste,
          toggleRightClickPaste,
          runMacro: () => setMacrosOpen(true),
          recordMacro: startMacroRecording,
          saveToFile: () => void saveTerminalOutput(id),
          print: () => printTerminalOutput(id),
          settings: openSettings,
        }} />;
      })()}
      {tabMenu && <div className="tab-context-menu" role="menu" ref={(menu) => { if (menu) { menu.style.left = `${Math.max(8, Math.min(tabMenu.x, window.innerWidth - menu.offsetWidth - 8))}px`; menu.style.top = `${Math.max(8, Math.min(tabMenu.y, window.innerHeight - menu.offsetHeight - 8))}px`; } }} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setTabMenu(null); } }}>
        {tabMenu.inTerminal && <>
          <button type="button" role="menuitem" autoFocus disabled={!terminalInstancesRef.current.get(tabMenu.id)?.terminal.hasSelection()} onClick={() => { setTabMenu(null); void copyTerminalSelection(); }}>Copy</button>
          <button type="button" role="menuitem" onClick={() => { const id = tabMenu.id; setTabMenu(null); requestTerminalFocus(id); void handleTerminalPaste(id, nativeTerminalIdsRef.current.get(id) ?? null, readClipboardText, settings.general.confirmMultilinePaste); }}>Paste</button>
        </>}
        <button type="button" role="menuitem" autoFocus={!tabMenu.inTerminal} onClick={() => { closeTerminal(tabMenu.id); setTabMenu(null); }}>Close tab <kbd>{formatShortcut(settings.keyboard.closeTab)}</kbd></button>
        <button type="button" role="menuitem" disabled={terminalTabs.length < 2} onClick={() => { closeOtherTerminals(tabMenu.id); setTabMenu(null); }}>Close all except this tab</button>
        <button type="button" role="menuitem" onClick={() => { closeAllTerminals(); setTabMenu(null); }}>Close all tabs</button>
        <div className="tab-color-row" role="group" aria-label="Set tab color"><span>Tab color</span>
          {([["var(--coral)", "Red"], ["var(--warn)", "Amber"], ["var(--mint)", "Green"], ["var(--g1)", "Blue"], ["var(--g2)", "Violet"]] as const).map(([hue, name]) => <button key={name} type="button" className="tab-color-swatch" title={name} aria-label={name} style={{ background: hue }} onClick={() => { const id = tabMenu.id; setTabColors((current) => ({ ...current, [id]: hue })); setTabMenu(null); }} />)}
          <button type="button" className="tab-color-swatch none" title="Default color" aria-label="Default color" onClick={() => { const id = tabMenu.id; setTabColors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== id))); setTabMenu(null); }}><X size={10} /></button>
        </div>
        <button type="button" role="menuitem" onClick={() => { togglePinTab(tabMenu.id); setTabMenu(null); }}>{pinnedTabs.includes(tabMenu.id) ? "Unpin this tab" : "Pin this tab"}</button>
        <button type="button" role="menuitem" onClick={() => { void toggleWindowFullscreen(); setTabMenu(null); }}>Fullscreen on / off</button>
        <button type="button" role="menuitem" onClick={() => { const id = tabMenu.id; setTabMenu(null); void renameTerminal(id); }}>Rename tab… <kbd>{formatShortcut("Mod+Shift+R")}</kbd></button>
        {IS_TAURI && terminalInstancesRef.current.has(tabMenu.id) && <button type="button" role="menuitem" onClick={() => { const id = tabMenu.id; setTabMenu(null); void saveTerminalOutput(id); }}>Save terminal output…</button>}
        {terminalInstancesRef.current.has(tabMenu.id) && <button type="button" role="menuitem" onClick={() => { const id = tabMenu.id; setTabMenu(null); printTerminalOutput(id); }}>Print terminal output…</button>}
        <button type="button" role="menuitem" onClick={() => { adjustTerminalFontSize("increase"); setTabMenu(null); }}>Increase font size</button>
        <button type="button" role="menuitem" onClick={() => { adjustTerminalFontSize("decrease"); setTabMenu(null); }}>Decrease font size</button>
        <button type="button" role="menuitem" disabled={terminalTabs[0]?.id === tabMenu.id} onClick={() => { moveTerminal(tabMenu.id, -1); setTabMenu(null); }}>Move tab left <kbd>{formatShortcut("Ctrl+Shift+PageUp")}</kbd></button>
        <button type="button" role="menuitem" disabled={terminalTabs[terminalTabs.length - 1]?.id === tabMenu.id} onClick={() => { moveTerminal(tabMenu.id, 1); setTabMenu(null); }}>Move tab right <kbd>{formatShortcut("Ctrl+Shift+PageDown")}</kbd></button>
        <button type="button" role="menuitem" onClick={() => { reconnectTerminal(tabMenu.id); setTabMenu(null); }}>Reconnect / restart</button>
        <button type="button" role="menuitem" onClick={() => { duplicateTerminal(tabMenu.id); setTabMenu(null); }}>Duplicate</button>
        {IS_TAURI && (detachedTabs.includes(tabMenu.id)
          ? <button type="button" role="menuitem" onClick={() => { reattachTab(tabMenu.id); setTabMenu(null); }}>Reattach this tab</button>
          : <button type="button" role="menuitem" disabled={!nativeTerminalIdsRef.current.get(tabMenu.id) || terminalTabs.some((tab) => tab.id === tabMenu.id && !hasTerminal(tab.remoteProtocol))} onClick={() => { const id = tabMenu.id; setTabMenu(null); void detachTab(id); }}>Move tab to a new window</button>)}
        <button type="button" role="menuitem" disabled={closedTabs.length === 0} onClick={() => { reopenClosedTerminal(); setTabMenu(null); }}>Reopen closed tab <kbd>{formatShortcut("Mod+Shift+T")}</kbd></button>
        <button type="button" role="menuitemcheckbox" aria-checked={restoreTabs} onClick={() => { const next = !restoreTabs; setRestoreTabs(next); writeUiPref("restoreTabs", next ? "1" : "0"); setTabMenu(null); }}>{restoreTabs ? <Check size={13} /> : <span className="menu-check-spacer" />} Restore tabs on next launch</button>
      </div>}
      {groupPickScope && <GroupPicker path={groupPickScope.path} sessions={savedSessions.filter((session) => groupPickScope.ids.includes(session.id))} onClose={() => setGroupPickScope(null)} onOpen={(ids) => { setGroupPickScope(null); void openSessionGroup(groupPickScope.path, ids); }} />}
      {sessionImportOpen && <SessionImportDialog onClose={() => setSessionImportOpen(false)} onImported={(message) => { refreshSavedSessions(); setSessionNotice(message); setConnectionError(null); }} />}
      {broadcastOpen && <BroadcastModal terminals={terminalTabs} selectedIds={broadcastTargetIds}
        onClose={closeBroadcastSettings}
        onToggle={(id) => setBroadcastTargetIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])}
        onEnable={() => {
          if (broadcastTargetIds.length === 0 || broadcastTargetIds.some((id) => terminalAuditStateRef.current.get(id) !== "connected")) {
            return "Select only ready terminals before enabling broadcast.";
          }
          if (broadcastTargetIds.some((id) => {
            const nativeId = nativeTerminalIdsRef.current.get(id);
            return nativeId !== undefined && terminalInputQueueRef.current.hasPendingWrites(nativeId);
          })) {
            return "A selected terminal is still sending earlier input. Wait, then check its command line before enabling broadcast.";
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
    </main>
  );
}

function newLocalSession() {
  return {
    id: crypto.randomUUID(), protocol: "LOCAL", hostname: "localhost", port: 0, username: null, auth: { kind: "none" },
    jump_hosts: [], tags: [], favorite: false, startup_directory: null, startup_command: null, notes: null,
  };
}

function toSessionListItem(session: SavedSession): SessionListItem {
  const kube = kubeDetails(session);
  if (kube) {
    return { id: session.id, name: session.name, detail: `${kube.context} · ${kube.namespace || "default"}`, type: "K8S", folder: session.folder ?? "Unfiled", active: false, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
  }
  const wsl = wslDetails(session);
  if (wsl) {
    return { id: session.id, name: session.name, detail: wsl.username ? `${wsl.username} · ${wsl.distribution}` : wsl.distribution, type: "WSL", folder: session.folder ?? "Unfiled", active: false, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
  }
  if (session.protocol === "LOCAL") {
    return { id: session.id, name: session.name, detail: "Local shell · localhost", type: "LOCAL", folder: session.folder ?? "Local terminals", active: true, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
  }
  if (session.protocol === "SERIAL" && session.serial_profile) {
    return { id: session.id, name: session.name, detail: `${session.serial_profile.device} · ${session.serial_profile.baud_rate}`, type: session.protocol, folder: session.folder ?? "Serial devices", active: false, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
  }
  if (session.protocol === "TELNET") {
    const port = session.port && session.port !== 23 ? `:${session.port}` : "";
    return { id: session.id, name: session.name, detail: `${session.hostname}${port} · unencrypted`, type: session.protocol, folder: session.folder ?? "Telnet sessions", active: false, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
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

type RemoteEditorDoc = { id: string; sessionId: string; document: RemoteTextDocument; stillConnected: () => boolean };
type VirtualItem = { key: string; height: number; depth: number; node: ReactNode };
const FOLDER_ITEM_HEIGHT = 28;
const TREE_INDENT_PX = 16;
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
    {items.slice(start, end).map((item, index) => <div key={item.key} className="virtual-row" style={{ top: offsets[start + index], height: item.height, paddingLeft: item.depth * TREE_INDENT_PX }}>{item.node}</div>)}
  </div>;
}

function GroupPicker({ path, sessions, onClose, onOpen }: { path: string; sessions: SavedSession[]; onClose: () => void; onOpen: (ids: string[]) => void }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(sessions.map((session) => session.id)));
  const toggle = (id: string) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  return <Modal labelledBy="group-picker-title" onClose={onClose}>
    <section className="import-dialog group-picker">
      <header className="import-dialog-header">
        <h2 id="group-picker-title">Open sessions in {path}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button>
      </header>
      <div className="import-summary"><span>{selected.size} of {sessions.length} selected · {GROUP_OPEN_CONCURRENCY} connect at a time</span><span>Select <button type="button" className="link-button" onClick={() => setSelected(new Set(sessions.map((session) => session.id)))}>all</button> · <button type="button" className="link-button" onClick={() => setSelected(new Set())}>none</button></span></div>
      <ul className="group-picker-list">{sessions.map((session) => <li key={session.id}><label><input type="checkbox" checked={selected.has(session.id)} onChange={() => toggle(session.id)} /> <span>{session.name}</span> <code>{session.username ? `${session.username}@` : ""}{session.hostname}{session.port !== 22 ? `:${session.port}` : ""}</code></label></li>)}</ul>
      <footer className="import-dialog-footer">
        <button type="button" className="outline-button" onClick={onClose}>Cancel</button>
        <button type="button" className="primary-button" data-initial-focus disabled={selected.size === 0} onClick={() => onOpen(sessions.filter((session) => selected.has(session.id)).map((session) => session.id))}>Open {selected.size}</button>
      </footer>
    </section>
  </Modal>;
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
        <div><h2 id="session-batch-title">Edit saved sessions</h2><p>Choose profiles and apply the same changes to them.</p></div>
        <button type="button" className="icon-button" aria-label="Close bulk editing" onClick={close} disabled={saving}><X size={17} /></button>
      </header>
      <fieldset disabled={saving}>
        <div className="session-editor-grid">
          <label>Folder filter<select value={folderFilter} onChange={(event) => setFolderFilter(event.target.value)}><option value="">All folders</option>{folders.map(({ path }) => <option value={path} key={path}>{path}</option>)}</select></label>
          <label>Find sessions<input value={nameFilter} data-initial-focus onChange={(event) => setNameFilter(event.target.value)} placeholder="Name or host" /></label>
        </div>
        <div className="import-summary"><span>{selected.size} selected · {sshCount} SSH · {shown.length} shown</span><span>
          <button type="button" className="link-button" disabled={!shown.length} onClick={() => setSelected((current) => new Set([...current, ...shown.map(({ id }) => id)]))}>Select shown</button>
          {" · "}<button type="button" className="link-button" disabled={!selected.size} onClick={() => setSelected(new Set())}>Clear selection</button>
        </span></div>
        <ul className="group-picker-list session-batch-list">{shown.map((session) => <li key={session.id}><label>
          <input type="checkbox" checked={selected.has(session.id)} onChange={(event) => toggle(session.id, event.target.checked)} />
          <span title={session.name}>{session.name}</span><code>{session.protocol}</code>
        </label></li>)}</ul>
        <div className="session-editor-grid">
          <label className="quick-connect-check-row"><input type="checkbox" checked={move} onChange={(event) => setMove(event.target.checked)} /> Move selected profiles</label>
          <label>Destination folder<input value={folder} disabled={!move} placeholder="Unfiled" onChange={(event) => setFolder(event.target.value)} /><small>Use / for subfolders. Leave blank for Unfiled.</small></label>
          <label>SSH username<input value={username} disabled={sshCount === 0} onChange={(event) => setUsername(event.target.value)} placeholder="Keep current username" /></label>
          <label>SSH private key path<input value={keyRef} disabled={sshCount === 0} onChange={(event) => setKeyRef(event.target.value)} placeholder="Keep current authentication" /></label>
          {keyRef.trim() && <label className="quick-connect-wide">Vault passphrase reference <span className="optional">optional</span><input value={credentialRef} disabled={sshCount === 0} onChange={(event) => setCredentialRef(event.target.value)} /></label>}
        </div>
      </fieldset>
      {error && <div className="connect-error" role="alert">{error}</div>}
      <div className="session-editor-footer">
        <span className="remote-editor-safety">SSH settings apply to the {sshCount} selected SSH profiles.</span>
        <div><button type="button" className="outline-button" disabled={saving} onClick={close}>Cancel</button><button type="submit" className="primary-button" disabled={!canSave || saving}>{saving ? "Applying…" : "Apply changes"}</button></div>
      </div>
    </form>
  </Modal>;
}

function SessionRow({ name, detail, type, active, favorite, accent = "default", onMenu, onSelect, onSftp, onEdit, onDuplicate, onDelete, onToggleFavorite }: SessionListItem & { accent?: SessionAccent; onMenu?: (event: ReactMouseEvent) => void; onSelect: () => void; onSftp?: () => void; onEdit?: () => void; onDuplicate?: () => void; onDelete?: () => void; onToggleFavorite: () => void }) {
  const { hue, label } = sessionAccentOptions[accent];
  return <div onContextMenu={onMenu} className={`session-row ${active ? "active" : ""}`} style={hue ? { "--session-accent": hue } as CSSProperties : undefined} title={hue ? `${name} · ${detail} · ${label}` : `${name} · ${detail}`}><button className="session-row-main" onClick={(event) => { if (event.detail === 0) onSelect(); }} onDoubleClick={onSelect}><span className={`session-icon ${type === "LOCAL" ? "local" : type === "WEB" ? "web" : "remote"} type-${type.toLowerCase()}`}><SessionTypeIcon type={type} /></span><span className="session-copy"><strong>{name}</strong><small>{detail}</small></span>{type !== "SSH" && type !== "LOCAL" && <span className="session-type">{type}</span>}</button><div className="session-row-actions">{onSftp && <button className="session-action" onClick={onSftp} aria-label={`Open SFTP for ${name}`} title="Connect and open SFTP files"><FolderOpen size={12} /></button>}{onEdit && <button className="session-action" onClick={onEdit} aria-label={`Edit ${name}`} title="Edit session"><Pencil size={12} /></button>}{onDuplicate && <button className="session-action" onClick={onDuplicate} aria-label={`Duplicate ${name}`} title="Duplicate session"><Copy size={12} /></button>}{onDelete && <button className="session-action danger" onClick={onDelete} aria-label={`Delete ${name}`} title="Delete session"><Trash2 size={12} /></button>}<button className={`session-favorite ${favorite ? "selected" : ""}`} onClick={onToggleFavorite} aria-label={`${favorite ? "Remove" : "Add"} ${name} ${favorite ? "from" : "to"} favorites`} title={favorite ? "Remove from favorites" : "Add to favorites"}><Star size={13} fill={favorite ? "currentColor" : "none"} /></button></div></div>;
}

const MAX_REMEMBERED_SESSIONS = 40;

/** Stores the newest value and forgets the oldest session once the limit is reached. */
function rememberBounded<Value>(cache: Map<string, Value>, key: string, value: Value): void {
  cache.delete(key);
  cache.set(key, value);
  const oldest = cache.keys().next().value;
  if (cache.size > MAX_REMEMBERED_SESSIONS && oldest !== undefined) cache.delete(oldest);
}

const MONITOR_BAR_INTERVAL_SECONDS = 4;
const MONITOR_HISTORY_LENGTH = 40;

function formatRate(bytesPerSecond: number): string {
  const bits = bytesPerSecond * 8;
  if (bits >= 1e9) return `${(bits / 1e9).toFixed(2)} Gb/s`;
  if (bits >= 1e6) return `${(bits / 1e6).toFixed(2)} Mb/s`;
  return `${(bits / 1e3).toFixed(1)} Kb/s`;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  return days > 0 ? `${days} days` : `${Math.floor(seconds / 3600)} h`;
}

function Sparkline({ values }: { values: number[] }) {
  const width = 70;
  const height = 18;
  const step = width / (MONITOR_HISTORY_LENGTH - 1);
  const offset = (MONITOR_HISTORY_LENGTH - values.length) * step;
  const points = values.map((value, index) => `${(offset + index * step).toFixed(1)},${(height - (Math.max(0, Math.min(100, value)) / 100) * (height - 1)).toFixed(1)}`).join(" ");
  return <svg className="sparkline" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    {values.length > 1 && <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.2" />}
  </svg>;
}

/** MobaXterm-style live strip; every cell shows more detail on hover. */
function MonitorStrip({ snapshot }: { snapshot: RemoteMonitorSnapshot | null }) {
  const [history, setHistory] = useState<number[]>([]);
  useEffect(() => {
    if (snapshot?.cpuUsedPercent == null) return;
    const cpu = snapshot.cpuUsedPercent;
    setHistory((current) => [...current, cpu].slice(-MONITOR_HISTORY_LENGTH));
  }, [snapshot]);
  if (!snapshot) return <div className="monitor-strip"><span className="monitor-wait">Collecting remote metrics…</span></div>;
  const total = snapshot.memoryTotalBytes;
  const used = total && snapshot.memoryAvailableBytes != null ? total - snapshot.memoryAvailableBytes : null;
  const disks = snapshot.disks?.length ? snapshot.disks : snapshot.rootDiskUsedPercent != null ? [{ mount: "/", usedPercent: snapshot.rootDiskUsedPercent, totalBytes: snapshot.rootDiskTotalBytes ?? 0, usedBytes: snapshot.rootDiskUsedBytes ?? 0 }] : [];
  const cell = (key: string, title: string, children: ReactNode) => <span className="monitor-cell" key={key} title={title}>{children}</span>;
  return <div className="monitor-strip" role="status" aria-label="Remote monitoring">
    {snapshot.hostname && cell("host", `${snapshot.hostname}\n${snapshot.kernel ?? ""}`, <strong>{snapshot.hostname}</strong>)}
    {snapshot.cpuUsedPercent != null && cell("cpu", `CPU ${snapshot.cpuUsedPercent}%${snapshot.loadAverage ? `\nLoad average: ${snapshot.loadAverage.map((value) => value.toFixed(2)).join(" ")}` : ""}${snapshot.processCount != null ? `\n${snapshot.processCount} processes` : ""}`, <><span className="monitor-key">CPU</span><span className="monitor-num">{snapshot.cpuUsedPercent}%</span><Sparkline values={history} /></>)}
    {snapshot.cpuUsedPercent == null && snapshot.loadAverage && cell("load", "Load average (1, 5, 15 min)", <><span className="monitor-key">load</span><span className="monitor-num">{snapshot.loadAverage.map((value) => value.toFixed(2)).join(" ")}</span></>)}
    {total && used != null && cell("ram", `Memory used ${formatGiB(used)} of ${formatGiB(total)}\nAvailable ${formatGiB(total - used)}`, <><span className="monitor-key">RAM</span><span className="monitor-num">{(used / 1024 ** 3).toFixed(2)} GB / {(total / 1024 ** 3).toFixed(2)} GB</span></>)}
    {snapshot.networkRxBytesPerSecond != null && cell("net", "Network throughput over all interfaces", <><span className="monitor-down">↓ {formatRate(snapshot.networkRxBytesPerSecond)}</span><span className="monitor-up">↑ {formatRate(snapshot.networkTxBytesPerSecond ?? 0)}</span></>)}
    {snapshot.uptimeSeconds != null && cell("up", `Uptime ${formatUptime(snapshot.uptimeSeconds)}`, <><span className="monitor-key">⏱</span><span className="monitor-num">{formatUptime(snapshot.uptimeSeconds)}</span></>)}
    {snapshot.currentUser && cell("user", `Logged in as ${snapshot.currentUser}${snapshot.sessionCount != null ? `\n${snapshot.sessionCount} login session(s) on the host` : ""}`, <span className="monitor-num">{snapshot.currentUser}{snapshot.sessionCount ? ` (x${snapshot.sessionCount})` : ""}</span>)}
    {disks.map((disk) => cell(`disk-${disk.mount}`, `${disk.mount}: ${disk.usedPercent}% used${disk.totalBytes ? `\n${formatGiB(disk.usedBytes)} of ${formatGiB(disk.totalBytes)}` : ""}`, <span className={`monitor-disk${disk.usedPercent >= 90 ? " monitor-disk-critical" : disk.usedPercent >= 80 ? " monitor-disk-warn" : ""}`}>{disk.mount}: {disk.usedPercent}%</span>))}
  </div>;
}

function formatGiB(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
}

function MonitorBarToggle({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return <span className={`monitor-bar${on ? " monitor-bar-on" : ""}`}>
    <label title="Show live CPU, memory, network and disk usage of the remote host"><input type="checkbox" checked={on} onChange={(event) => onChange(event.target.checked)} /> Remote monitoring</label>
  </span>;
}

function SftpDock({ panelRef, children }: { panelRef: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const [width, setWidth] = useState(() => clampSftpDockWidth(Number(readUiPref("sftpDockWidth") ?? SFTP_DOCK_DEFAULT)));
  const latestWidth = useRef(width);
  const resize = (width: number) => {
    latestWidth.current = clampSftpDockWidth(width);
    setWidth(latestWidth.current);
  };
  const persistWidth = () => writeUiPref("sftpDockWidth", String(latestWidth.current));
  return <>
    <div id="sftp-dock" className="sftp-dock" style={{ width: `${width}%` }} ref={panelRef}>{children}</div>
    <div className="sftp-dock-divider" role="separator" aria-label="Resize file panel" aria-controls="sftp-dock"
      tabIndex={0} aria-orientation="vertical" aria-valuemin={SFTP_DOCK_MIN} aria-valuemax={SFTP_DOCK_MAX} aria-valuenow={width}
      onPointerDown={(event) => {
        if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
        if (bounds?.width) resize((event.clientX - bounds.left) * 100 / bounds.width);
      }}
      onLostPointerCapture={persistWidth}
      onDoubleClick={() => { resize(SFTP_DOCK_DEFAULT); persistWidth(); }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        resize(width + (event.key === "ArrowLeft" ? -4 : 4));
        persistWidth();
      }}
    />
  </>;
}

/** MobaXterm-style one-line SFTP errors ("SFTP error #3: Permission denied"). */
function conciseSftpError(message: string): string {
  if (message.includes("denied file access")) return "SFTP error #3: Permission denied";
  if (message.includes("could not find the path")) return "SFTP error #2: No such file or directory";
  if (message.includes("connection was lost")) return "SFTP error: connection lost, reconnect SSH";
  return message.replace(/^invalid SSH request:\s*/, "");
}

function RemotePathBar({ path, disabled, parentDisabled, label, onNavigate }: { path: string; disabled: boolean; parentDisabled: boolean; label?: string; onNavigate: (path: string) => void }) {
  const [draft, setDraft] = useState(path);
  useEffect(() => setDraft(path), [path]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const target = draft.trim();
    if (target) onNavigate(target);
  };
  return <form className="remote-path-bar" onSubmit={submit}>
    {label && <span className="eyebrow">{label}</span>}
    <button type="button" className="remote-path-up" aria-label="Parent directory" title="Parent directory" disabled={parentDisabled} onClick={() => onNavigate(remoteParentPath(path))}><ArrowUp size={14} /></button>
    <input className="remote-path-input" aria-label="Remote path" title="Type a path and press Enter" spellCheck={false} value={draft} disabled={disabled}
      onChange={(event) => setDraft(event.target.value)} onFocus={(event) => event.currentTarget.select()} onKeyDown={(event) => { if (event.key === "Escape") setDraft(path); }} />
  </form>;
}

function FileTypeIcon({ name }: { name: string }) {
  const badge = fileBadge(name);
  if (!badge) return <FileText size={15} />;
  return <span className="file-badge" style={{ background: badge.color }} aria-hidden="true">{badge.label}</span>;
}

const FILE_NAME_ORDER = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

type RemoteFileRowActions = {
  openMenu: (menu: { entry: RemoteEntry; x: number; y: number }) => void;
  openEntry: (entry: RemoteEntry) => void;
  download: (entry: RemoteEntry) => void;
  onNavigate: (path: string) => void;
  onRename: (entry: RemoteEntry) => void;
  onDelete: (entry: RemoteEntry) => void;
  onSetPermissions: (entry: RemoteEntry) => void;
  onCopyPath: (entry: RemoteEntry) => void;
  onEdit: (entry: RemoteEntry, encoding: RemoteTextDocument["encoding"]) => void;
};

/** Transfer progress and monitoring redraw the panel often; a long list only changes with its files. */
const RemoteFileRows = memo(function RemoteFileRows({ entries, docked, openEncoding, actionsRef }: { entries: RemoteEntry[]; docked: boolean; openEncoding: RemoteTextDocument["encoding"]; actionsRef: { readonly current: RemoteFileRowActions } }) {
  return <>
      {entries.map((entry) => <div className={`remote-file-row ${entry.isDirectory ? "directory" : ""}`} key={entry.path} onContextMenu={(event) => { event.preventDefault(); actionsRef.current.openMenu({ entry, x: event.clientX, y: event.clientY }); }}>
        <button className="remote-file-main" onClick={() => entry.isDirectory ? actionsRef.current.onNavigate(entry.path) : undefined} onDoubleClick={() => !entry.isDirectory && actionsRef.current.openEntry(entry)} aria-label={entry.isDirectory ? `Open ${entry.name}` : entry.name} title={entry.isRegular ? `${entry.name} · double-click to ${opensAsText(entry.name) ? "edit" : "open with the default program"}` : entry.name}>
          <span className="remote-file-icon">{entry.isDirectory ? <Folder size={15} /> : <FileTypeIcon name={entry.name} />}</span><span>{entry.name}</span><small>{docked ? (entry.isRegular && entry.size != null ? formatBytes(entry.size) : "") : remoteEntryDetails(entry)}</small>
        </button>
        <button className="remote-file-action" onClick={() => actionsRef.current.download(entry)} title={`${entry.isDirectory ? "Download directory" : "Download"} ${entry.name}`} aria-label={`${entry.isDirectory ? "Download directory" : "Download"} ${entry.name}`}><Download size={14} /></button>
        {entry.isRegular && <button className="remote-file-action" onClick={() => actionsRef.current.onEdit(entry, openEncoding)} title={`Edit ${entry.name} as ${openEncoding}`} aria-label={`Edit ${entry.name}`}><SquarePen size={14} /></button>}
        {!docked && <>
        <button className="remote-file-action" onClick={() => actionsRef.current.onCopyPath(entry)} title={`Copy path for ${entry.name}`} aria-label={`Copy path for ${entry.name}`}><Copy size={14} /></button>
        <button className="remote-file-action" onClick={() => actionsRef.current.onSetPermissions(entry)} title={`Change permissions for ${entry.name}`} aria-label={`Change permissions for ${entry.name}`}><Settings2 size={14} /></button>
        <button className="remote-file-action" onClick={() => actionsRef.current.onRename(entry)} title={`Rename ${entry.name}`} aria-label={`Rename ${entry.name}`}><TextCursorInput size={14} /></button>
        <button className="remote-file-action danger" onClick={() => actionsRef.current.onDelete(entry)} title={`Delete ${entry.name}`} aria-label={`Delete ${entry.name}`}><Trash2 size={14} /></button>
        </>}
      </div>)}
  </>;
});

function RemoteFilesView({ docked, ftp, entries, path, status, error, localDropActive, transfers, onSwitchView, onNavigate, onDownload, onUpload, onCreateDirectory, onRename, onDelete, onSetPermissions, onCopyPath, onEdit, onOpenExternal, onCancelTransfer, onRetryTransfer }: {
  docked: boolean;
  /** Set for a tab that only has files. "plain": not encrypted. */
  ftp?: "plain" | "encrypted";
  entries: RemoteEntry[];
  path: string;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  localDropActive: boolean;
  transfers: SshTransferEvent[];
  onSwitchView: () => void;
  onNavigate: (path: string) => void;
  onDownload: (entry: RemoteEntry, protocol: TransferProtocol) => void;
  onUpload: (protocol: TransferProtocol, pickerKind?: LocalUploadPickerKind) => void;
  onCreateDirectory: () => void;
  onRename: (entry: RemoteEntry) => void;
  onDelete: (entry: RemoteEntry) => void;
  onSetPermissions: (entry: RemoteEntry) => void;
  onCopyPath: (entry: RemoteEntry) => void;
  onEdit: (entry: RemoteEntry, encoding: RemoteTextDocument["encoding"]) => void;
  onOpenExternal: (entry: RemoteEntry, chooser: boolean) => void;
  onCancelTransfer: (transferId: string) => void;
  onRetryTransfer: (transfer: SshTransferEvent) => void;
}) {
  const [transferProtocol, setTransferProtocol] = useState<TransferProtocol>("sftp");
  const [openEncoding, setOpenEncoding] = useState<RemoteTextDocument["encoding"]>("utf-8");
  const [sort, setSort] = useState<RemoteFileSort>("name");
  const [showHidden, setShowHidden] = useState(!docked);
  const [fileMenu, setFileMenu] = useState<{ entry: RemoteEntry; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!fileMenu) return;
    const close = () => setFileMenu(null);
    const onKey = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("click", close); window.removeEventListener("keydown", onKey); };
  }, [fileMenu]);
  const openEntry = (entry: RemoteEntry) => {
    if (entry.isDirectory) onNavigate(entry.path);
    else if (entry.isRegular) { if (opensAsText(entry.name)) onEdit(entry, openEncoding); else onOpenExternal(entry, false); }
  };
  const rowActions: RemoteFileRowActions = {
    openMenu: setFileMenu, openEntry, onNavigate, onRename, onDelete, onSetPermissions, onCopyPath, onEdit,
    download: (entry) => onDownload(entry, entry.isDirectory ? "sftp" : transferProtocol),
  };
  const rowActionsRef = useRef(rowActions);
  useLayoutEffect(() => { rowActionsRef.current = rowActions; });
  const parentPath = remoteParentPath(path);
  const visibleEntries = useMemo(() => entries
    .filter((entry) => showHidden || !entry.name.startsWith("."))
    .slice()
    .sort((first, second) => {
      if (sort === "type" && first.isDirectory !== second.isDirectory) return first.isDirectory ? -1 : 1;
      if (sort === "size" && first.size !== second.size) {
        if (first.size == null) return 1;
        if (second.size == null) return -1;
        return second.size > first.size ? 1 : -1;
      }
      if (sort === "modified" && first.modifiedUnixSeconds !== second.modifiedUnixSeconds) return (second.modifiedUnixSeconds ?? 0) > (first.modifiedUnixSeconds ?? 0) ? 1 : -1;
      return FILE_NAME_ORDER.compare(first.name, second.name);
    }), [entries, showHidden, sort]);
  return <section className={`remote-files${docked ? " remote-files-docked" : ""}`} aria-label="Remote files">
      <div className="remote-files-toolbar">
      <RemotePathBar path={path} disabled={status === "idle"} parentDisabled={status === "idle" || status === "loading"} onNavigate={onNavigate} label={docked ? undefined : ftp ? "FTP" : "SFTP"} />
      <div className="remote-files-toolbar-actions">
        {!ftp && <button className="outline-button" aria-label={docked ? "Expand files" : "Open terminal"} title={docked ? "Expand files" : "Open terminal"} onClick={onSwitchView}>{docked ? <Maximize2 size={14} /> : <TerminalIcon size={14} />}<span>{docked ? "Expand files" : "Open terminal"}</span></button>}
        {!docked && <>
        {!ftp && <label className="transfer-protocol-select">Transport<select aria-label="Transfer transport" value={transferProtocol} onChange={(event) => setTransferProtocol(event.target.value as TransferProtocol)}><option value="sftp">SFTP · recommended</option><option value="scp">SCP · legacy files</option></select></label>}
        <label className="transfer-protocol-select">Sort<select aria-label="Sort remote files" value={sort} onChange={(event) => setSort(event.target.value as RemoteFileSort)}><option value="name">Name</option><option value="type">Type</option><option value="size">Size</option><option value="modified">Modified</option></select></label>
        <label className="transfer-protocol-select">Open text as<select aria-label="Encoding for opening remote text files" value={openEncoding} onChange={(event) => setOpenEncoding(event.target.value as RemoteTextDocument["encoding"])}><option value="utf-8">UTF-8</option><option value="windows-1252">Windows-1252</option></select></label>
        <label className="remote-files-hidden"><input type="checkbox" checked={showHidden} onChange={(event) => setShowHidden(event.target.checked)} /> Hidden</label>
        </>}
        <button className="outline-button" aria-label="New folder" title="New folder" onClick={onCreateDirectory} disabled={status !== "ready"}><FolderPlus size={14} /><span>New folder</span></button>
        <button className="outline-button" aria-label="Upload files" title="Upload files" onClick={() => onUpload(transferProtocol, "files")} disabled={status !== "ready"}><Upload size={14} /><span>Upload files</span></button>
        <button className="outline-button" aria-label="Upload folder" title="Upload folder" onClick={() => onUpload("sftp", "directory")} disabled={status !== "ready"}><FolderUp size={14} /><span>Upload folder</span></button>
        <button className="outline-button" aria-label="Refresh directory" title="Refresh directory" onClick={() => onNavigate(path)} disabled={status === "loading" || status === "idle"}><RefreshCw size={14} /><span>{status === "loading" ? "Refreshing" : "Refresh"}</span></button>
      </div>
    </div>
    <div className="remote-files-meta"><span>{status === "ready" ? `${visibleEntries.length}${visibleEntries.length === entries.length ? "" : ` of ${entries.length}`} entries` : status === "error" ? "Unable to list directory" : status === "idle" ? "Waiting for the connection" : "Loading files"}</span>{ftp === "plain" ? <span className="remote-files-unsafe"><ShieldAlert size={13} /> Not encrypted</span> : !docked && <span className="remote-files-safe"><ShieldCheck size={13} /> {ftp ? "FTPS · encrypted" : "Native transport · bounded transfers"}</span>}</div>
    {localDropActive && <div className="remote-files-drop-zone" role="status"><Upload size={16} /><strong>Drop files or folders to upload with {ftp ? "FTP" : "SFTP"}</strong><span>The destination and overwrite decision will still be confirmed.</span></div>}
    {error && <div className="remote-files-error" role="alert"><CircleX size={14} /><span>{error}</span></div>}
    <div className="remote-files-list">
      <div className="remote-file-row parent"><button className="remote-file-main" aria-label="Parent directory" title="Parent directory" onClick={() => onNavigate(parentPath)} disabled={status !== "ready"}><span className="remote-file-icon"><Folder size={15} /></span><span>..</span><small>parent directory</small></button></div>
      <RemoteFileRows entries={visibleEntries} docked={docked} openEncoding={openEncoding} actionsRef={rowActionsRef} />
      {status === "ready" && entries.length === 0 && <div className="remote-files-empty">This directory is empty.</div>}
    </div>
    {fileMenu && <div className="tab-context-menu" role="menu" ref={(menu) => { if (menu) { menu.style.left = `${Math.max(8, Math.min(fileMenu.x, window.innerWidth - menu.offsetWidth - 8))}px`; menu.style.top = `${Math.max(8, Math.min(fileMenu.y, window.innerHeight - menu.offsetHeight - 8))}px`; } }} onClick={(event) => event.stopPropagation()}>
      {(() => {
        const entry = fileMenu.entry;
        const item = (label: string, run: () => void, disabled = false, danger = false) => <button type="button" role="menuitem" className={danger ? "danger" : undefined} disabled={disabled} onClick={() => { setFileMenu(null); run(); }}>{label}</button>;
        return <>
          {item("Open", () => openEntry(entry))}
          {item("Open with default text editor", () => onEdit(entry, openEncoding), !entry.isRegular)}
          {item("Open with…", () => onOpenExternal(entry, true), !entry.isRegular)}
          {item("Open with default program", () => onOpenExternal(entry, false), !entry.isRegular)}
          {item("Download", () => onDownload(entry, entry.isDirectory ? "sftp" : transferProtocol))}
          {item("Rename", () => onRename(entry))}
          {item("Copy file path", () => onCopyPath(entry))}
          {item("Permissions…", () => onSetPermissions(entry))}
          <div className="tcm-sep" role="separator" />
          {item("Delete from server", () => onDelete(entry), false, true)}
        </>;
      })()}
    </div>}
    {transfers.length > 0 && <TransferPanel transfers={transfers} onCancelTransfer={onCancelTransfer} onRetryTransfer={onRetryTransfer} />}
    {!docked && !ftp && <div className="remote-files-note">SFTP is the default and supports bounded recursive transfers. SCP is available for single-file compatibility transfers; directories always use SFTP. Individual files commit from temporary local or remote paths, and cancellation never presents a partial local file as complete.</div>}
  </section>;
}

function RemoteEditorPane({ docId, active, onDirtyChange, document, quitBlocked, onClose, onReload, onSave, onSaveAs }: { docId: string; active: boolean; onDirtyChange: (id: string, dirty: boolean) => void; document: RemoteTextDocument; quitBlocked: boolean; onClose: () => Promise<void>; onReload: (dirty: boolean) => Promise<RemoteTextDocument | null>; onSave: (content: string, encoding: RemoteTextDocument["encoding"]) => Promise<void>; onSaveAs: (path: string, content: string, encoding: RemoteTextDocument["encoding"], overwrite: boolean) => Promise<void> }) {
  const highlightRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLPreElement>(null);
  const editorInputRef = useRef<HTMLTextAreaElement>(null);
  const [content, setContent] = useState(document.content);
  const [encoding, setEncoding] = useState<RemoteTextDocument["encoding"]>(document.encoding);
  const [searchQuery, setSearchQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [wrap, setWrap] = useState(false);
  const [showWhitespace, setShowWhitespace] = useState(false);
  const [languageChoice, setLanguageChoice] = useState<RemoteEditorLanguage | "auto">("auto");
  const [gotoLine, setGotoLine] = useState("");
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localDraftSaved, setLocalDraftSaved] = useState(false);
  const findInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const gotoInputRef = useRef<HTMLInputElement>(null);
  const dirty = content !== document.content || encoding !== document.encoding;
  const editorText = content.replace(/\r\n?/g, "\n");
  const lineCount = editorText.split("\n").length;
  const lineNumbers = useMemo(() => Array.from({ length: lineCount }, (_, index) => index + 1).join("\n"), [lineCount]);
  const findOptions = useMemo(() => ({ matchCase, regex: useRegex }), [matchCase, useRegex]);
  const find = useMemo(() => findMatches(editorText, searchQuery, findOptions), [editorText, searchQuery, findOptions]);
  const matchCount = find.matches.length;
  const language = languageChoice === "auto" ? remoteEditorLanguage(document.path) : languageChoice;
  const lineEnding = detectLineEnding(content);
  const highlightedHtml = useMemo(() => {
    const html = highlightRemoteCode(editorText, language);
    return showWhitespace ? markWhitespace(html) : html;
  }, [editorText, language, showWhitespace]);

  useEffect(() => {
    onDirtyChange(docId, dirty);
  }, [dirty, docId, onDirtyChange]);
  useEffect(() => () => onDirtyChange(docId, false), [docId, onDirtyChange]);

  useLayoutEffect(() => {
    const input = editorInputRef.current;
    const focused = globalThis.document.activeElement;
    const focusIsFree = focused === globalThis.document.body || Boolean(focused?.closest(".remote-editor-tabs"));
    if (active && !busy && input?.closest("dialog[open]") && focusIsFree) {
      input.focus({ preventScroll: true });
    }
  }, [active, busy]);

  const close = async () => {
    if (busy) return;
    if (dirty && !await confirmAction("Discard unsaved remote changes?")) return;
    setBusy(true);
    try {
      await onClose();
    } catch (closeError) {
      setError(String(closeError));
    } finally {
      setBusy(false);
    }
  };

  const reload = async () => {
    setBusy(true);
    try {
      const reloaded = await onReload(dirty);
      if (!reloaded) return;
      // The same server revision keeps this component mounted: reset it too.
      setContent(reloaded.content);
      setEncoding(reloaded.encoding);
      setError(null);
      setLocalDraftSaved(false);
    } catch (reloadError) {
      setError(String(reloadError));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!dirty) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(content, encoding);
    } catch (saveError) {
      setError(String(saveError));
    } finally {
      setBusy(false);
    }
  };

  const commitText = (nextText: string) => {
    setContent((current) => applyRemoteEditorInput(current, nextText, document.content));
    setLocalDraftSaved(false);
  };

  const selectRange = (text: string, start: number, end: number) => {
    const input = editorInputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(start, end);
    if (wrap) return;
    const lineHeight = Number.parseFloat(getComputedStyle(input).lineHeight) || 20;
    const top = (lineOfOffset(text, start) - 1) * lineHeight;
    if (top < input.scrollTop || top > input.scrollTop + input.clientHeight - lineHeight * 2) {
      input.scrollTop = Math.max(0, top - input.clientHeight / 2);
    }
  };

  const selectLater = (text: string, start: number, end: number) => {
    window.requestAnimationFrame(() => selectRange(text, start, end));
  };

  const stepMatch = (direction: 1 | -1) => {
    const input = editorInputRef.current;
    const index = direction === 1
      ? nextMatchIndex(find.matches, input?.selectionEnd ?? 0)
      : previousMatchIndex(find.matches, input?.selectionStart ?? 0);
    const match = find.matches[index];
    if (match) selectRange(editorText, match.start, match.end);
  };

  const replaceAll = () => {
    if (!searchQuery || matchCount === 0) return;
    commitText(replaceMatches(editorText, searchQuery, replacement, findOptions));
  };

  const replaceCurrent = () => {
    const input = editorInputRef.current;
    const index = find.matches.findIndex((match) => match.start === input?.selectionStart && match.end === input?.selectionEnd);
    if (index === -1) {
      stepMatch(1);
      return;
    }
    const nextText = replaceMatches(editorText, searchQuery, replacement, findOptions, index);
    commitText(nextText);
    const resume = find.matches[index].end + (nextText.length - editorText.length);
    const following = findMatches(nextText, searchQuery, findOptions).matches;
    const target = following[nextMatchIndex(following, resume)];
    if (target) selectLater(nextText, target.start, target.end);
  };

  const goToLine = () => {
    const line = Number.parseInt(gotoLine, 10);
    if (!Number.isFinite(line) || line < 1) return;
    const start = lineStartOffset(editorText, Math.min(line, lineCount));
    selectRange(editorText, start, start);
  };

  const applyFormat = (unit: "lines" | "exact", transform: (region: string) => string) => {
    const input = editorInputRef.current;
    const selection = { start: input?.selectionStart ?? 0, end: input?.selectionEnd ?? 0 };
    const result = transformRegion(editorText, selection, unit, transform);
    if (result.text === editorText) return;
    commitText(result.text);
    const hadSelection = selection.end > selection.start;
    selectLater(result.text, hadSelection ? result.selection.start : selection.start, hadSelection ? result.selection.end : selection.start);
  };

  const setEnding = (to: LineEnding) => {
    setContent((current) => convertLineEnding(current, to));
    setLocalDraftSaved(false);
  };

  const updateCursor = (input: HTMLTextAreaElement) => {
    const offset = input.selectionStart;
    const line = lineOfOffset(editorText, offset);
    setCursor({ line, column: offset - lineStartOffset(editorText, line) + 1 });
  };

  const focusWithSelection = (input: HTMLInputElement | null, seed: boolean) => {
    if (!input) return;
    const selected = editorInputRef.current ? editorText.slice(editorInputRef.current.selectionStart, editorInputRef.current.selectionEnd) : "";
    if (seed && selected && !selected.includes("\n") && selected.length <= 200) setSearchQuery(selected);
    input.focus();
    input.select();
  };

  const handleShortcut = (event: ReactKeyboardEvent<HTMLElement>) => {
    const command = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (command && key === "f") { event.preventDefault(); focusWithSelection(findInputRef.current, true); }
    else if (command && key === "h") { event.preventDefault(); focusWithSelection(replaceInputRef.current, false); }
    else if (command && key === "g") { event.preventDefault(); focusWithSelection(gotoInputRef.current, false); }
    else if (command && key === "s" && !event.shiftKey) { event.preventDefault(); void save(); }
    else if (event.key === "F3") { event.preventDefault(); stepMatch(event.shiftKey ? -1 : 1); }
  };

  const syntaxEntries: EditorMenuEntry[] = ([["auto", "Auto-detect"], ["plain", "Plain text"], ["shell", "Shell"], ["json", "JSON"], ["yaml", "YAML"], ["ini", "INI / config"]] as const)
    .map(([value, label]) => ({ label, checked: languageChoice === value, onSelect: () => setLanguageChoice(value) }));
  const viewEntries: EditorMenuEntry[] = [
    { label: "Word wrap", checked: wrap, onSelect: () => setWrap((current) => !current) },
    { label: "Show spaces, tabs and line ends", checked: showWhitespace, onSelect: () => setShowWhitespace((current) => !current) },
  ];
  const endingEntries: EditorMenuEntry[] = ([["crlf", "Windows (CRLF)"], ["lf", "Unix (LF)"], ["cr", "Classic Mac (CR)"]] as const)
    .map(([value, label]) => ({ label, checked: lineEnding === value, onSelect: () => setEnding(value) }));
  const formatEntries: EditorMenuEntry[] = [
    { label: "Indent", onSelect: () => applyFormat("lines", (region) => indentLines(region, "  ")) },
    { label: "Outdent", onSelect: () => applyFormat("lines", (region) => outdentLines(region, 2)) },
    "separator",
    { label: "Tabs to spaces", onSelect: () => applyFormat("lines", (region) => tabsToSpaces(region, 4)) },
    { label: "Leading spaces to tabs", onSelect: () => applyFormat("lines", (region) => leadingSpacesToTabs(region, 4)) },
    { label: "Trim trailing whitespace", onSelect: () => applyFormat("lines", trimTrailingWhitespace) },
    "separator",
    { label: "UPPERCASE", onSelect: () => applyFormat("exact", (region) => changeCase(region, "upper")) },
    { label: "lowercase", onSelect: () => applyFormat("exact", (region) => changeCase(region, "lower")) },
    "separator",
    { label: "Sort lines A → Z", onSelect: () => applyFormat("lines", (region) => sortLines(region, false)) },
    { label: "Sort lines Z → A", onSelect: () => applyFormat("lines", (region) => sortLines(region, true)) },
    { label: "Remove duplicate lines", onSelect: () => applyFormat("lines", uniqueLines) },
  ];

  const saveAs = async () => {
    const target = await promptText("Remote target path", document.path);
    if (!target?.trim() || target === document.path) return;
    const overwrite = await chooseOverwrite("Choose how an existing remote target should be handled. Replace promotes a complete file with a recovery copy; Create only refuses an existing target.");
    if (overwrite === null) return;
    setBusy(true);
    setError(null);
    try {
      await onSaveAs(target, content, encoding, overwrite);
    } catch (saveError) {
      setError(String(saveError));
    } finally {
      setBusy(false);
    }
  };

  const saveDraftLocally = async () => {
    setBusy(true);
    setError(null);
    setLocalDraftSaved(false);
    try {
      setLocalDraftSaved(await invoke<boolean>("local_export_text", {
        suggestedName: `${document.path}.draft.txt`,
        text: content,
      }));
    } catch (saveError) {
      setError(String(saveError));
    } finally {
      setBusy(false);
    }
  };

  const syncHighlightScroll = (event: ReactUIEvent<HTMLTextAreaElement>) => {
    if (!highlightRef.current) return;
    highlightRef.current.scrollTop = event.currentTarget.scrollTop;
    highlightRef.current.scrollLeft = event.currentTarget.scrollLeft;
    if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
  };

  return <section className="remote-editor-modal" onKeyDown={handleShortcut}>
    <div className="session-editor-heading"><div><h2>{document.path.split("/").pop()}</h2><p title={document.revision}>{document.path} · {formatBytes(document.size)}</p></div><button type="button" className="icon-button" aria-label="Close remote editor" onClick={close} disabled={busy}><X size={17} /></button></div>
    <div className="remote-editor-menubar"><EditorMenu label="View" entries={viewEntries} /><EditorMenu label="Format" entries={formatEntries} /><EditorMenu label="Line endings" entries={endingEntries} /><EditorMenu label="Syntax" entries={syntaxEntries} /><label className="remote-editor-goto">Go to line<input ref={gotoInputRef} inputMode="numeric" value={gotoLine} onChange={(event) => setGotoLine(event.target.value.replace(/\D/g, ""))} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); goToLine(); } }} aria-label="Go to line" placeholder="Ctrl+G" /></label><span className="remote-editor-menubar-note">Format applies to the selection, or the whole file</span></div>
    <div className="remote-editor-toolbar"><div className="remote-editor-search"><input ref={findInputRef} value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); stepMatch(event.shiftKey ? -1 : 1); } }} placeholder="Find (Ctrl+F)" aria-label="Find in remote file" /><input ref={replaceInputRef} value={replacement} onChange={(event) => setReplacement(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); replaceCurrent(); } }} placeholder="Replace with (Ctrl+H)" aria-label="Replacement text" /><label className="remote-editor-case" title="Match case"><input type="checkbox" aria-label="Match case" checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} /> Aa</label><label className="remote-editor-case" title="Regular expression"><input type="checkbox" aria-label="Regular expression" checked={useRegex} onChange={(event) => setUseRegex(event.target.checked)} /> .*</label><button type="button" className="outline-button" onClick={() => stepMatch(-1)} disabled={matchCount === 0} aria-label="Previous match" title="Previous match (Shift+F3)">↑</button><button type="button" className="outline-button" onClick={() => stepMatch(1)} disabled={matchCount === 0} aria-label="Next match" title="Next match (F3)">↓</button><button type="button" className="outline-button" onClick={replaceCurrent} disabled={!searchQuery || matchCount === 0 || busy}>Replace</button><button type="button" className="outline-button" onClick={replaceAll} disabled={!searchQuery || matchCount === 0 || busy}>Replace all</button>{find.error ? <span className="remote-editor-find-error" role="alert">Invalid pattern</span> : searchQuery && <span>{matchCount.toLocaleString()} match{matchCount === 1 ? "" : "es"}</span>}</div><div className="remote-editor-meta"><label>Save encoding<select value={encoding} onChange={(event) => setEncoding(event.target.value as RemoteTextDocument["encoding"])} aria-label="Remote file save encoding" disabled={busy}><option value="utf-8">UTF-8</option><option value="windows-1252">Windows-1252</option></select></label><span title="Line ending style">{lineEnding === "none" ? "—" : lineEnding === "mixed" ? "MIXED" : lineEnding.toUpperCase()}</span><span>Ln {cursor.line}, Col {cursor.column}</span><span>{lineCount.toLocaleString()} lines</span><span className={dirty ? "remote-editor-dirty" : ""}>{dirty ? "Unsaved changes" : "No local changes"}</span></div></div>
    {error && <div className="connect-error remote-editor-error" role="alert"><CircleX size={14} /><span>{error.includes("changed since") ? "The remote file changed after it was opened. Reload it before saving to avoid overwriting someone else’s work." : error.includes("target already exists") ? "That remote target already exists. Choose Replace when using Save as if overwriting is intentional." : error}</span></div>}
    {quitBlocked && <div className="remote-editor-save-warning" role="status"><ShieldCheck size={14} /><span>Close this file before quitting. Save any edits you want to keep.</span></div>}
    {document.backupCleanupFailed && <div className="remote-editor-save-warning" role="status"><ShieldCheck size={14} /><span>{remoteEditorSaveNotice(document.path, true)}</span></div>}
    {localDraftSaved && <div className="workspace-notice remote-editor-draft-saved" role="status"><CheckCircle2 size={14} /><span>UTF-8 draft saved on this computer.</span></div>}
    <div className={`remote-editor-code-shell${wrap ? " remote-editor-wrap" : ""}`}>
      <pre ref={gutterRef} className="remote-editor-gutter" aria-hidden="true">{lineNumbers}</pre>
      <pre ref={highlightRef} className="remote-editor-highlight" aria-hidden="true" dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
      <textarea ref={editorInputRef} className="remote-editor-textarea" value={editorText} onChange={({ currentTarget: { value } }) => { setContent((current) => applyRemoteEditorInput(current, value, document.content)); setLocalDraftSaved(false); }} onScroll={syncHighlightScroll} onSelect={(event) => updateCursor(event.currentTarget)} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label="Remote file contents" disabled={busy} />
    </div>
    <div className="session-editor-footer"><span className="remote-editor-safety"><ShieldCheck size={13} /> Saving checks for changes made by others</span><div><button type="button" className="outline-button" onClick={close} disabled={busy}>Close</button><button type="button" className="outline-button" onClick={() => void reload()} disabled={busy}>Reload from server</button><button type="button" className="outline-button" onClick={() => void saveDraftLocally()} disabled={busy || !dirty}>Save local draft…</button><button type="button" className="outline-button" onClick={() => void saveAs()} disabled={busy}>{busy ? "Working…" : "Save as"}</button><button type="button" className="primary-button" onClick={() => void save()} disabled={busy || !dirty}>{busy ? "Saving…" : "Save remote file"}</button></div></div>
  </section>;
}

type RemoteEditorWorkspaceProps = {
  docs: RemoteEditorDoc[];
  activeId: string;
  quitBlocked: boolean;
  onActivate: (id: string) => void;
  onCloseDoc: (id: string) => Promise<void>;
  onCloseAll: () => Promise<void>;
  onOpenPath: (path: string) => Promise<void>;
  onReload: (id: string, dirty: boolean) => Promise<RemoteTextDocument | null>;
  onSave: (id: string, content: string, encoding: RemoteTextDocument["encoding"]) => Promise<void>;
  onSaveAs: (id: string, path: string, content: string, encoding: RemoteTextDocument["encoding"], overwrite: boolean) => Promise<void>;
};

function RemoteEditorWorkspace({ docs, activeId, quitBlocked, onActivate, onCloseDoc, onCloseAll, onOpenPath, onReload, onSave, onSaveAs }: RemoteEditorWorkspaceProps) {
  const [dirtyIds, setDirtyIds] = useState<ReadonlySet<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [newPath, setNewPath] = useState("");
  const [openError, setOpenError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  const onDirtyChange = useCallback((id: string, dirty: boolean) => {
    setDirtyIds((current) => {
      if (current.has(id) === dirty) return current;
      const next = new Set(current);
      if (dirty) next.add(id); else next.delete(id);
      return next;
    });
  }, []);

  const closeTab = async (doc: RemoteEditorDoc) => {
    if (dirtyIds.has(doc.id) && !await confirmAction(`Discard unsaved changes in ${doc.document.path.split("/").pop()}?`)) return;
    await onCloseDoc(doc.id);
  };

  const closeAll = async () => {
    const count = docs.filter((doc) => dirtyIds.has(doc.id)).length;
    if (count > 0 && !await confirmAction(`Discard unsaved changes in ${count} file${count === 1 ? "" : "s"}?`)) return;
    await onCloseAll();
  };

  const openTyped = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (opening || !newPath.trim()) return;
    setOpening(true);
    setOpenError(null);
    try {
      await onOpenPath(newPath);
      setNewPath("");
      setAdding(false);
    } catch (error) {
      setOpenError(String(error));
    } finally {
      setOpening(false);
    }
  };

  return <Modal label="Remote file editor" onClose={() => void closeAll()}>
    <div className="remote-editor-workspace">
      <div className="remote-editor-tabs" role="tablist" aria-label="Open remote files">
        {docs.map((doc) => {
          const name = doc.document.path.split("/").pop() || doc.document.path;
          return <div key={doc.id} className={`remote-editor-tab${doc.id === activeId ? " active" : ""}`}>
            <button type="button" role="tab" aria-selected={doc.id === activeId} title={doc.document.path} onClick={() => onActivate(doc.id)}>
              {name}{dirtyIds.has(doc.id) && <span className="remote-editor-tab-dirty" role="img" aria-label="unsaved changes">●</span>}
            </button>
            <button type="button" className="remote-editor-tab-close" aria-label={`Close ${name}`} onClick={() => void closeTab(doc)}><X size={12} /></button>
          </div>;
        })}
        {adding
          ? <form className="remote-editor-tab-open" onSubmit={(event) => void openTyped(event)}>
            <input autoFocus value={newPath} onChange={(event) => setNewPath(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setAdding(false); setOpenError(null); } }} placeholder="/path/to/file or name next to this file" aria-label="Remote file to open" disabled={opening} />
            <button type="submit" className="outline-button" disabled={opening || !newPath.trim()}>Open</button>
          </form>
          : <button type="button" className="remote-editor-tab-add" aria-label="Open another remote file" title="Open another file" onClick={() => setAdding(true)}><Plus size={13} /></button>}
        {openError && <span className="remote-editor-find-error" role="alert">{openError}</span>}
      </div>
      {docs.map((doc) => <div key={`${doc.id}:${doc.document.revision}`} className="remote-editor-pane" hidden={doc.id !== activeId}>
        <RemoteEditorPane docId={doc.id} active={doc.id === activeId} onDirtyChange={onDirtyChange} document={doc.document} quitBlocked={quitBlocked}
          onClose={() => onCloseDoc(doc.id)}
          onReload={(dirty) => onReload(doc.id, dirty)}
          onSave={(content, encoding) => onSave(doc.id, content, encoding)}
          onSaveAs={(path, content, encoding, overwrite) => onSaveAs(doc.id, path, content, encoding, overwrite)} />
      </div>)}
    </div>
  </Modal>;
}

function TransferManagerView({ transfers, onCancelTransfer, onRetryTransfer }: { transfers: SshTransferEvent[]; onCancelTransfer: (transferId: string) => void; onRetryTransfer: (transfer: SshTransferEvent) => void }) {
  const active = transfers.filter((transfer) => !["completed", "cancelled", "failed"].includes(transfer.state)).length;
  const completed = transfers.filter((transfer) => transfer.state === "completed").length;
  return <section className="transfer-manager" aria-label="Global transfer manager">
    <div className="transfer-manager-heading"><div><span className="eyebrow">WORKSPACE / TRANSFERS</span><strong>Global transfer manager</strong><p>All SFTP and SCP jobs share one bounded queue. Each job can be cancelled without presenting a partial file as complete.</p></div><div className="transfer-manager-summary"><span><b>{active}</b> active</span><span><b>{completed}</b> completed</span><span><b>{transfers.length}</b> retained</span></div></div>
    <div className="transfer-manager-meta"><span>Latest jobs across every SSH session</span><span className="remote-files-safe"><ShieldCheck size={13} /> Native transport · bounded concurrency</span></div>
    <TransferPanel transfers={transfers} onCancelTransfer={onCancelTransfer} onRetryTransfer={onRetryTransfer} />
    <div className="transfer-manager-note">Transfers are retained in memory for the current application run. Source and destination paths are displayed for operator review; secrets are never included in transfer events.</div>
  </section>;
}

function AuditHistoryView({ events, onClear }: { events: AuditEvent[]; onClear: () => void }) {
  return <section className="audit-manager" aria-label="Local audit history">
    <div className="audit-manager-heading"><div><span className="eyebrow">LOCAL / AUDIT</span><strong>Audit history</strong><p>Bounded lifecycle facts only. Terminal commands, remote paths, hostnames, errors, and credential material are never recorded.</p></div><button type="button" className="outline-button danger-button" onClick={onClear} disabled={events.length === 0}><Trash2 size={14} /> Clear history</button></div>
    <div className="audit-manager-meta"><span>{events.length} of 1,000 events retained</span><span className="remote-files-safe"><ShieldCheck size={13} /> Separate from sessions and vault</span></div>
    {events.length === 0 ? <div className="audit-empty"><History size={22} /><strong>No audit events yet</strong><span>Connection and transfer lifecycle events will appear here without recording terminal input.</span></div> : <div className="audit-list">{events.slice().reverse().map((event) => <div className="audit-row" key={event.id}><div className="audit-row-icon"><History size={15} /></div><div className="audit-row-copy"><strong>{auditEventLabel(event.kind)}</strong><small>{event.protocol ?? "LOCAL"} · {new Date(event.timestamp * 1000).toLocaleString()}</small></div></div>)}</div>}
    <div className="audit-manager-note">Audit history is local and bounded. It is not included in secret-free session exports and never becomes a terminal transcript.</div>
  </section>;
}

function auditEventLabel(kind: AuditEventKind): string {
  if (kind === "sessionOpened") return "Session opened";
  if (kind === "connectionSucceeded") return "Connection succeeded";
  if (kind === "connectionFailed") return "Connection failed";
  if (kind === "disconnected") return "Disconnected";
  if (kind === "transferCompleted") return "Transfer completed";
  return "Transfer failed";
}

function TransferPanel({ transfers, onCancelTransfer, onRetryTransfer }: { transfers: SshTransferEvent[]; onCancelTransfer: (transferId: string) => void; onRetryTransfer: (transfer: SshTransferEvent) => void }) {
  return <section className="transfer-panel" aria-label="Transfers"><div className="transfer-panel-heading"><span className="eyebrow">TRANSFER QUEUE</span><span>{transfers.length} retained</span></div>{transfers.length === 0 && <div className="transfer-empty"><ArrowDownToLine size={20} /><strong>No transfers yet</strong><span>Start an upload or download from a connected SSH or FTP session. Jobs will appear here across all sessions.</span></div>}{transfers.slice().reverse().map((transfer) => {
    const percent = transfer.totalBytes && transfer.totalBytes > 0 ? Math.min(100, Math.round((transfer.bytesTransferred / transfer.totalBytes) * 100)) : null;
    const active = !["completed", "cancelled", "failed"].includes(transfer.state);
    const retryable = transfer.state === "failed" || transfer.state === "cancelled";
    return <div className="transfer-row" key={transfer.transferId}><div className="transfer-row-icon">{transfer.state === "completed" ? <CheckCircle2 size={15} /> : transfer.state === "failed" ? <CircleX size={15} /> : <LoaderCircle className={active ? "spin" : ""} size={15} />}</div><div className="transfer-row-copy"><strong>{transfer.direction === "download" ? "↓" : "↑"} {transfer.destination.split(/[\\/]/).pop() || transfer.destination}</strong><small>{transfer.protocol.toUpperCase()} · {transfer.state} · {formatBytes(transfer.bytesTransferred)}{transfer.totalBytes ? ` / ${formatBytes(transfer.totalBytes)}` : ""}{percent === null ? "" : ` · ${percent}%`}{transfer.bytesPerSecond ? ` · ${formatBytesPerSecond(transfer.bytesPerSecond)}` : ""}{active && transfer.etaSeconds != null ? ` · ETA ${formatTransferEta(transfer.etaSeconds)}` : ""}</small><small className="transfer-paths" title={`${transfer.source} → ${transfer.destination}`}>{transfer.source} → {transfer.destination}</small>{transfer.error && <small className="transfer-error">{transfer.error}</small>}<div className="transfer-progress"><span style={{ width: `${percent ?? (active ? 8 : 100)}%` }} /></div></div>{active ? <button className="transfer-cancel" onClick={() => onCancelTransfer(transfer.transferId)} aria-label="Cancel transfer" title="Cancel transfer"><CircleX size={14} /></button> : retryable ? <button className="transfer-cancel" onClick={() => onRetryTransfer(transfer)} aria-label="Retry transfer" title="Retry transfer"><RefreshCw size={14} /></button> : null}</div>;
  })}</section>;
}

function RemoteMonitorView({ snapshot, status, error, live, intervalSeconds, onLiveChange, onIntervalChange, onRefresh }: { snapshot: RemoteMonitorSnapshot | null; status: "idle" | "loading" | "ready" | "error"; error: string | null; live: boolean; intervalSeconds: number; onLiveChange: (enabled: boolean) => void; onIntervalChange: (seconds: number) => void; onRefresh: () => void }) {
  const memoryUsed = snapshot?.memoryTotalBytes != null && snapshot.memoryAvailableBytes != null
    ? Math.max(0, snapshot.memoryTotalBytes - snapshot.memoryAvailableBytes)
    : null;
  const statusLabel = status === "loading" ? "Collecting" : status === "ready" ? "Snapshot ready" : status === "error" ? "Unavailable" : "Ready";
  return <section className="remote-monitor" aria-label="Remote system monitor">
    <div className="remote-monitor-toolbar">
      <div><span className="eyebrow">SSH / SYSTEM SNAPSHOT</span><strong>Remote system monitor</strong><p>Collect a bounded read-only snapshot through the active SSH connection. Live refresh is opt-in and stops when this view closes.</p></div>
      <div className="remote-monitor-actions"><span className={`remote-monitor-status monitor-${status}`}><span /> {statusLabel}</span><label className="remote-monitor-live"><input type="checkbox" checked={live} onChange={(event) => onLiveChange(event.target.checked)} /> Live <select value={intervalSeconds} onChange={(event) => { const next = Number(event.target.value); if (isRemoteMonitorRefreshInterval(next)) onIntervalChange(next); }} disabled={!live} aria-label="Live monitor interval">{REMOTE_MONITOR_REFRESH_INTERVALS.map((seconds) => <option key={seconds} value={seconds}>{seconds}s</option>)}</select></label><button className="primary-button" onClick={onRefresh} disabled={status === "loading"}><RefreshCw className={status === "loading" ? "spin" : ""} size={14} /> {status === "loading" ? "Collecting…" : "Refresh snapshot"}</button></div>
    </div>
    {error && <div className="connect-error remote-monitor-error" role="alert"><CircleX size={14} /><span>{error}</span></div>}
    {snapshot ? <>
      <div className="remote-monitor-identity"><div><span>Host</span><strong>{snapshot.hostname ?? "Unknown host"}</strong></div><div><span>Kernel</span><strong>{snapshot.kernel ?? "Unavailable"}</strong></div><div><span>Metrics</span><strong>{snapshot.supportedMetrics.length} available</strong></div></div>
      <div className="remote-monitor-grid">
        <MonitorMetric label="Uptime" value={formatDuration(snapshot.uptimeSeconds)} detail="remote clock" />
        <MonitorMetric label="Load average" value={snapshot.loadAverage ? snapshot.loadAverage.map((value) => value.toFixed(2)).join(" · ") : "Unavailable"} detail="1 / 5 / 15 min where supported" />
        <MonitorMetric label="Memory" value={memoryUsed != null && snapshot.memoryTotalBytes != null ? `${formatBytes(memoryUsed)} / ${formatBytes(snapshot.memoryTotalBytes)}` : "Unavailable"} detail="used / total" />
        <MonitorMetric label="Available memory" value={snapshot.memoryAvailableBytes != null ? formatBytes(snapshot.memoryAvailableBytes) : "Unavailable"} detail="best-effort capability" />
        <MonitorMetric label="Root disk" value={snapshot.rootDiskUsedPercent != null ? `${snapshot.rootDiskUsedPercent}% used` : "Unavailable"} detail="/ filesystem" />
        <MonitorMetric label="Processes" value={snapshot.processCount != null ? snapshot.processCount.toLocaleString() : "Unavailable"} detail="visible process count" />
      </div>
      <div className="remote-monitor-note"><ShieldCheck size={14} /><span>Only a fixed, read-only metrics query is sent. Missing commands or platform-specific files produce unavailable fields instead of an assumed Linux result.</span></div>
    </> : <div className="remote-monitor-empty"><Gauge size={21} /><strong>{status === "error" ? "No compatible metrics returned" : "No snapshot yet"}</strong><span>{status === "error" ? "The host may not expose the standard read-only capabilities." : "Refresh to request a one-shot snapshot from this SSH session."}</span></div>}
  </section>;
}

function MonitorMetric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <article className="remote-monitor-card"><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>;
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
  const statusLabel = status === "running" ? "Running" : status === "ready" ? "Ready" : status === "error" ? "Needs attention" : "Idle";
  const scanActive = scanStatus === "running";
  const diagnosticActive = diagnosticStatus === "running";
  const scanProgress = scanTotal > 0 ? Math.min(100, Math.round((scanScanned / scanTotal) * 100)) : 0;
  return <section className="diagnostics-view" aria-label="Network diagnostics">
    <div className="diagnostics-toolbar">
      <div><span className="eyebrow">NETWORK / DIAGNOSTICS</span><strong>Inspect one explicit target</strong><p>Resolve a hostname, check one TCP port, or run a bounded range from the desktop runtime. Nothing starts automatically.</p></div>
      <div className={`diagnostics-status diagnostics-${status}`}><span /> {statusLabel}</div>
    </div>
    <div className="diagnostics-target">
      <label className="diagnostics-host">Target host or IP<input value={host} onChange={(event) => onHostChange(event.target.value)} placeholder="127.0.0.1 or host.example" /></label>
      <label>TCP port<input inputMode="numeric" pattern="[0-9]+" value={port} onChange={(event) => onPortChange(event.target.value)} /></label>
      <label>Timeout ms<input inputMode="numeric" pattern="[0-9]+" value={timeout} onChange={(event) => onTimeoutChange(event.target.value)} /></label>
    </div>
    <div className="diagnostics-actions"><button className="outline-button" onClick={onResolve} disabled={status === "running" || diagnosticActive}><Search size={14} /> Resolve DNS</button><button className="primary-button" onClick={onCheckTcp} disabled={status === "running" || diagnosticActive}><Network size={14} /> Check TCP port</button><button className="outline-button" onClick={onInspectFingerprint} disabled={status === "running" || diagnosticActive}><KeyRound size={14} /> Inspect SSH key</button><button className="outline-button" onClick={onPing} disabled={diagnosticActive}><Radio size={14} /> Ping</button><button className="outline-button" onClick={onTraceroute} disabled={diagnosticActive}><Activity size={14} /> Traceroute</button>{diagnosticActive && <button className="outline-button danger-button" onClick={onCancelDiagnostic}><CircleX size={14} /> Cancel {diagnosticKind}</button>}</div>
    <div className="diagnostics-trace-options"><label>Traceroute max hops<input inputMode="numeric" pattern="[0-9]+" value={traceMaxHops} onChange={(event) => onTraceMaxHopsChange(event.target.value)} disabled={diagnosticActive} /><small>1–32 hops; platform permissions may limit results.</small></label></div>
    {error && <div className="connect-error diagnostics-error" role="alert"><CircleX size={14} /><span>{error}</span></div>}
    <div className="diagnostics-results">
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">DNS / ADDRESSES</span><Search size={15} /></div><h3>{addresses.length > 0 ? `${addresses.length} address${addresses.length === 1 ? "" : "es"}` : "No lookup yet"}</h3>{addresses.length > 0 ? <div className="diagnostic-addresses">{addresses.map((address) => <code key={address}>{address}</code>)}</div> : <p>Enter a target and run an explicit lookup. Results are kept in this view only.</p>}</article>
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">TCP / REACHABILITY</span><Network size={15} /></div>{result ? <><h3>{result.host}:{result.port}</h3><div className={`diagnostic-result diagnostic-result-${result.status}`}><span /> {result.status === "open" ? "Open" : result.status === "closed" ? "Closed" : result.status === "timed-out" ? "Timed out" : "Failed"}</div><p>The result describes TCP reachability only; it does not authenticate or identify the service.</p></> : <><h3>No TCP check yet</h3><p>Choose a port explicitly, then run a bounded connection check.</p></>}</article>
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">SSH / HOST KEY</span><KeyRound size={15} /></div>{fingerprint ? <><h3>{fingerprint.host}:{fingerprint.port}</h3><div className="diagnostic-fingerprint"><code>{fingerprint.fingerprint}</code></div><p>Observed during one unauthenticated SSH handshake. Nothing was added to known_hosts.</p></> : <><h3>No SSH key observed</h3><p>Inspect an explicit SSH target to read its server fingerprint without using credentials.</p></>}</article>
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">ICMP / PING</span><Radio size={15} /></div>{pingResult ? <><h3>{pingResult.reachable ? "Reachable" : "No reply"}</h3><div className={`diagnostic-result ${pingResult.reachable ? "diagnostic-result-open" : "diagnostic-result-closed"}`}><span /> {pingResult.elapsedMs} ms observed</div><p>One platform-native echo request was sent to the explicit target.</p></> : <><h3>No ping yet</h3><p>Ping uses one bounded platform-native probe and can be cancelled.</p></>}</article>
      <article className="diagnostic-card"><div className="diagnostic-card-heading"><span className="eyebrow">PATH / TRACEROUTE</span><Activity size={15} /></div>{tracerouteResult ? <><h3>{tracerouteResult.reached ? "Destination reached" : "Path incomplete"}</h3><div className={`diagnostic-result ${tracerouteResult.reached ? "diagnostic-result-open" : "diagnostic-result-timed-out"}`}><span /> {tracerouteResult.hops.length} hop lines · {tracerouteResult.elapsedMs} ms</div><pre className="diagnostic-hops">{tracerouteResult.hops.length > 0 ? tracerouteResult.hops.join("\n") : "No hop output returned."}</pre></> : <><h3>No route trace yet</h3><p>Traceroute is bounded to the selected maximum hops and timeout.</p></>}</article>
    </div>
    <section className="diagnostics-scan" aria-label="Bounded TCP port scan">
      <div className="diagnostics-scan-heading"><div><span className="eyebrow">TCP / BOUNDED SCAN</span><h3>Scan an explicit range</h3><p>Maximum 4096 ports, maximum 128 concurrent checks, and a visible cancellation control.</p></div><span className={`diagnostics-scan-state scan-${scanStatus}`}>{scanStatus === "idle" ? "Ready" : scanStatus}</span></div>
      <div className="diagnostics-scan-fields"><label>Start port<input inputMode="numeric" pattern="[0-9]+" value={scanStart} onChange={(event) => onScanStartChange(event.target.value)} disabled={scanActive} /></label><label>End port<input inputMode="numeric" pattern="[0-9]+" value={scanEnd} onChange={(event) => onScanEndChange(event.target.value)} disabled={scanActive} /></label><label>Concurrency<input inputMode="numeric" pattern="[0-9]+" value={scanConcurrency} onChange={(event) => onScanConcurrencyChange(event.target.value)} disabled={scanActive} /></label><div className="diagnostics-scan-action">{scanActive ? <button className="outline-button" onClick={onCancelScan}><CircleX size={14} /> Cancel scan</button> : <button className="primary-button" onClick={onStartScan}><Search size={14} /> Start bounded scan</button>}</div></div>
      {(scanStatus !== "idle" || scanResults.length > 0) && <div className="diagnostics-scan-progress"><div className="diagnostics-progress-label"><span>{scanId ? `Scan ${scanId.slice(0, 8)}` : "Scan"}</span><strong>{scanScanned}/{scanTotal || "—"} · {scanProgress}%</strong></div><div className="diagnostics-progress-track"><span style={{ width: `${scanProgress}%` }} /></div><div className="diagnostics-open-results">{scanResults.length > 0 ? scanResults.filter((item) => item.status === "open").map((item) => <code key={item.port}>{item.port} open</code>) : <span>No open ports reported yet.</span>}</div></div>}
    </section>
    <div className="diagnostics-note"><ShieldCheck size={14} /><span>Safety boundary: target, range, hop limit, concurrency, timeout, and action are explicit. SSH key inspection uses no credentials, agent, personal key, or known_hosts file; results are diagnostics only.</span></div>
  </section>;
}

function formatRemoteModified(seconds?: number | null) {
  if (seconds == null || !Number.isFinite(seconds)) return "modified unknown";
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime()) ? "modified unknown" : `modified ${date.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" })}`;
}

function remoteEntryDetails(entry: RemoteEntry) {
  const details = [
    entry.isDirectory ? "directory" : entry.isSymlink ? "symlink" : entry.isRegular ? (entry.size == null ? "size unknown" : formatBytes(entry.size)) : "special file",
    formatRemoteModified(entry.modifiedUnixSeconds),
    formatRemotePermissions(entry.permissions),
    formatRemoteOwner(entry),
  ].filter(Boolean);
  return details.join(" · ");
}

function formatRemotePermissions(permissions?: number | null) {
  if (permissions == null || !Number.isFinite(permissions)) return null;
  return `mode ${((permissions >>> 0) & 0o7777).toString(8).padStart(4, "0")}`;
}

function formatRemoteOwner(entry: RemoteEntry) {
  const owner = entry.owner?.trim() || (entry.uid != null ? `uid ${entry.uid}` : null);
  const group = entry.group?.trim() || (entry.gid != null ? `gid ${entry.gid}` : null);
  return owner && group ? `${owner}:${group}` : owner || group;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatBytesPerSecond(bytes: number) {
  return `${formatBytes(bytes)}/s`;
}

function formatTransferEta(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);
  return `${minutes}m ${String(remainingSeconds).padStart(2, "0")}s`;
}

function formatDuration(seconds?: number | null) {
  if (seconds == null || !Number.isFinite(seconds)) return "Unavailable";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

type MenuItem = { label: string; hint?: string; disabled?: boolean; onSelect: () => void; pinned?: boolean; onTogglePin?: () => void };

function MenuButton({ label, items, className, buttonRef, children }: { label: string; items: MenuItem[]; className?: string; buttonRef?: RefObject<HTMLButtonElement | null>; children: ReactNode }) {
  const ownRef = useRef<HTMLButtonElement>(null);
  const ref = buttonRef ?? ownRef;
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  const close = (refocus: boolean) => { setPosition(null); if (refocus) ref.current?.focus(); };
  return <>
    <button ref={ref} type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={position !== null} onClick={() => {
      const bounds = ref.current?.getBoundingClientRect();
      setPosition((current) => current || !bounds ? null : { top: bounds.bottom + 4, left: Math.max(8, Math.min(bounds.left, window.innerWidth - 260)) });
    }}>{children}</button>
    {position && createPortal(<div className="tab-context-menu" role="menu" aria-label={label} style={position}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== ref.current) close(false); }}
      onKeyDown={(event) => {
        if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); close(true); return; }
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const enabled = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const index = enabled.indexOf(document.activeElement as HTMLButtonElement);
        enabled[(index + (event.key === "ArrowDown" ? 1 : enabled.length - 1)) % enabled.length]?.focus();
      }}>
      {items.map((item, index) => <div key={item.label} className={item.onTogglePin ? "menu-row has-pin" : "menu-row"}>
        <button type="button" role="menuitem" autoFocus={index === items.findIndex((entry) => !entry.disabled)} disabled={item.disabled} onClick={() => { close(true); item.onSelect(); }}>{item.label}{item.hint && <kbd>{item.hint}</kbd>}</button>
        {item.onTogglePin && <button type="button" role="menuitemcheckbox" aria-checked={item.pinned} className={item.pinned ? "menu-pin pinned" : "menu-pin"} aria-label={`${item.pinned ? "Unpin" : "Pin"} ${item.label} ${item.pinned ? "from" : "to"} the toolbar`} title={item.pinned ? "Unpin from toolbar" : "Pin to toolbar"} onClick={item.onTogglePin}>{item.pinned ? <PinOff size={13} /> : <Pin size={13} />}</button>}
      </div>)}
    </div>, ref.current?.closest(".app-shell") ?? document.body)}
  </>;
}

function EmptyProtocolView({ view, onAction }: { view: "files" | "tunnels" | "monitor"; onAction?: () => void }) {
  const isFiles = view === "files";
  const isMonitor = view === "monitor";
  return <section className="empty-protocol"><div className="empty-protocol-art"><div className="empty-ring ring-one" /><div className="empty-ring ring-two" />{isFiles ? <Folder size={24} /> : isMonitor ? <Gauge size={24} /> : <Network size={24} />}</div><h2>{isFiles ? "Open an SSH session to browse files" : isMonitor ? "Connect an SSH session to inspect it" : "No tunnels are active"}</h2><p>{isFiles ? "Connect to a server and its files appear here and beside the terminal." : isMonitor ? "See load, memory and disk use once you are connected." : "Connect to a server, then forward a port through it."}</p>{onAction && <button className="outline-button" onClick={onAction}><Network size={14} /> Quick connect</button>}</section>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="metric"><span>{label}</span><strong>{value}</strong></div>;
}

function HelpModal({ keyboard, onClose }: { keyboard: AppSettings["keyboard"]; onClose: () => void }) {
  return <Modal label="MobaRust help" onClose={onClose}>
    <section className="help-modal">
      <div className="session-editor-heading">
        <div><span className="eyebrow">MOBA / HELP</span><h2>Operate safely</h2><p>Shortcuts, protocol boundaries, and the local-only testing posture.</p></div>
        <button type="button" className="icon-button" aria-label="Close help" onClick={onClose}><X size={17} /></button>
      </div>
      <div className="help-grid">
        <section className="help-section"><span className="settings-section-label">Shortcuts</span><div className="help-shortcut"><span>Quick connect</span><kbd>{formatShortcut(keyboard.quickConnect)}</kbd></div><div className="help-shortcut"><span>Command palette</span><kbd>{formatShortcut(keyboard.commandPalette)}</kbd></div><div className="help-shortcut"><span>New local terminal</span><kbd>{formatShortcut(keyboard.newTerminal)}</kbd></div><div className="help-shortcut"><span>Close tab</span><kbd>{formatShortcut(keyboard.closeTab)}</kbd></div><div className="help-shortcut"><span>Focus pane</span><kbd>{formatShortcut(keyboard.focusPane)}</kbd></div><div className="help-shortcut"><span>Split right / down</span><kbd>{formatShortcut(keyboard.splitRight)} / {formatShortcut(keyboard.splitDown)}</kbd></div>{fixedShortcuts().map(([label, keys]) => <div className="help-shortcut" key={label}><span>{label}</span><kbd>{keys}</kbd></div>)}{!usesMacShortcuts() && <p>Inside a terminal, plain Ctrl+letter keys go to the shell. Add Shift to use the app shortcut, for example Ctrl Shift N.</p>}<div className="help-shortcut"><span>Emergency broadcast disable</span><kbd>{formatShortcut(keyboard.emergencyBroadcastDisable)} / Esc</kbd></div></section>
        <section className="help-section"><span className="settings-section-label">Security boundary</span><p>Credential references may appear in session configuration, but passwords, passphrases, private-key bytes, and agent material stay in the Rust/native layer.</p><p>Remote terminal output is treated as untrusted text. Pasted multiline commands require confirmation by default.</p></section>
        <section className="help-section"><span className="settings-section-label">Protocol posture</span><p>SSH provides host-key verification, native PTY, SFTP, forwarding, bounded reconnect, and cancellation. Telnet and serial are clearly marked as unencrypted transports.</p><p>RDP and VNC run behind controlled native helper boundaries; packaging and cross-platform interoperability remain explicit release gates.</p></section>
        <section className="help-section"><span className="settings-section-label">Safe testing</span><p>Local validation uses temporary fixtures, synthetic credentials, and loopback services only. It does not inspect personal SSH directories, GitHub keys, your SSH agent, keychains, real hosts, or attached serial devices.</p></section>
      </div>
      <div className="session-editor-footer"><span className="remote-editor-safety"><ShieldCheck size={13} /> No credentials are read by this help screen</span><div><button type="button" className="primary-button" onClick={onClose}>Done</button></div></div>
    </section>
  </Modal>;
}

function CommandPalette({ keyboard, onClose, onNewTerminal, onNewShell, onNewWslTerminal, onQuickConnect, onOpenFiles, onOpenSettings, onOpenCredentials, onOpenSnippets, onOpenMacros, onOpenAudit, onToggleSidebar, onFocusPane, onSaveTerminalOutput, actions, sessions }: { actions: Array<{ label: string; hint: string; icon: LucideIcon; run: () => void }>; sessions: Array<{ label: string; hint: string; icon: LucideIcon; run: () => void }>; keyboard: AppSettings["keyboard"]; onClose: () => void; onNewTerminal: () => void; onNewShell: (shell: LocalShellChoice) => void; onNewWslTerminal: () => void; onQuickConnect: () => void; onOpenFiles: () => void; onOpenSettings: () => void; onOpenCredentials: () => void; onOpenSnippets: () => void; onOpenMacros: () => void; onOpenAudit: () => void; onToggleSidebar: () => void; onFocusPane: () => void; onSaveTerminalOutput: () => void }) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const commands = [
    ...quickActions(keyboard)
      .filter((action) => action.label !== "Command palette")
      .map((action) => ({
        ...action,
        run: action.shell ? () => onNewShell(action.shell!) : action.label === "New local terminal" ? onNewTerminal
          : action.label === "New WSL terminal" ? onNewWslTerminal
            : action.label === "Quick connect" ? onQuickConnect
            : action.label === "Open SFTP" ? onOpenFiles
              : action.label === "Settings" ? onOpenSettings
                : action.label === "Credential vault" ? onOpenCredentials
                    : action.label === "Snippets" ? onOpenSnippets
                      : action.label === "Macros" ? onOpenMacros
                        : action.label === "Audit history" ? onOpenAudit
                          : action.label === "Focus pane" ? onFocusPane
                          : onClose,
      })),
    { label: "Toggle sidebar", hint: formatShortcut(keyboard.toggleSidebar), icon: PanelLeftClose, run: onToggleSidebar },
    { label: "Save terminal output", hint: "Active text terminal", icon: ArrowDownToLine, run: onSaveTerminalOutput },
    ...actions,
    ...(query.trim() ? sessions : []),
  ].filter((action) => action.label.toLowerCase().includes(query.trim().toLowerCase()));

  useEffect(() => setActiveIndex(0), [query]);
  useEffect(() => {
    const item = document.getElementById(`command-${activeIndex}`);
    const list = item?.parentElement;
    if (!item || !list) return;
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight;
  }, [activeIndex]);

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

  return <Modal label="Command palette" onClose={onClose}><section className="command-palette"><div className="palette-search"><Search size={17} /><input data-initial-focus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={handleKeyDown} placeholder="Search commands and sessions" aria-label="Search commands and sessions" aria-controls="command-palette-list" aria-activedescendant={commands[activeIndex] ? `command-${activeIndex}` : undefined} /><kbd>ESC</kbd></div><div className="palette-section-label">Actions</div>{commands.length > 0 ? <div id="command-palette-list" className="palette-list" role="listbox" aria-label="Available commands">{commands.map((action, index) => { const ActionIcon = action.icon; return <button key={`${index}:${action.label}`} id={`command-${index}`} type="button" role="option" aria-selected={index === activeIndex} className={`palette-item ${index === activeIndex ? "active" : ""}`} onMouseEnter={() => setActiveIndex(index)} onClick={() => execute(index)}><ActionIcon size={16} /><span>{action.label}</span><kbd>{action.hint}</kbd></button>; })}</div> : <div className="palette-empty">No matching commands</div>}<div className="palette-footer"><span>Navigate <b>↑ ↓</b></span><span>Run <b>↵</b></span><span>Close <b>esc</b></span></div></section></Modal>;
}

function WslTerminalDialog({ onClose, onSelect }: { onClose: () => void; onSelect: (distribution: string) => void }) {
  const [distributions, setDistributions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!IS_TAURI) {
      setLoading(false);
      setError("WSL discovery requires the Windows desktop runtime.");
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
    ? "WSL is available only in the Windows desktop build."
    : error;

  return <Modal label="New WSL terminal" onClose={onClose}>
    <section className="quick-connect">
      <div className="quick-connect-heading">
        <div>
          <span className="eyebrow">LOCAL / WINDOWS</span>
          <h2>New WSL terminal</h2>
          <p>Choose an installed distribution. MobaRust does not execute a shell to discover or launch it.</p>
        </div>
        <button type="button" className="icon-button" aria-label="Close WSL terminal picker" onClick={onClose}><X size={17} /></button>
      </div>
      <div className="wsl-dialog-body">
        {loading ? <div className="wsl-empty"><LoaderCircle className="spin" size={20} /><strong>Checking Windows WSL</strong><span>This is a bounded local capability query.</span></div>
          : platformMessage ? <div className="wsl-empty"><ShieldAlert size={20} /><strong>WSL is unavailable</strong><span>{platformMessage}</span></div>
            : distributions.length === 0 ? <div className="wsl-empty"><TerminalIcon size={20} /><strong>No WSL distribution detected</strong><span>Install a distribution in Windows, then refresh this list.</span></div>
              : <div className="wsl-distribution-list" role="listbox" aria-label="Installed WSL distributions">{distributions.map((distribution) => <button key={distribution} type="button" className="wsl-distribution" role="option" onClick={() => onSelect(distribution)}><TerminalIcon size={16} /><span><strong>{distribution}</strong><small>Launch interactive shell</small></span><ExternalLink size={14} /></button>)}</div>}
      </div>
      <div className="quick-connect-footer">
        <span><ShieldCheck size={14} /> No SSH keys, credentials, or personal files are read</span>
        <div><button type="button" className="outline-button" onClick={onClose}>Cancel</button><button type="button" className="outline-button" onClick={() => void refresh()} disabled={loading}><RefreshCw className={loading ? "spin" : ""} size={14} /> Refresh</button></div>
      </div>
    </section>
  </Modal>;
}

function CredentialVaultModal({ portableVaultStatus, onClose, onSave, onDelete, onPortableSave, onPortableDelete }: { portableVaultStatus: PortableVaultStatus | null; onClose: () => void; onSave: (credentialId: string, secret: string) => Promise<void>; onDelete: (credentialId: string) => Promise<void>; onPortableSave: (credentialId: string, secret: string) => Promise<void>; onPortableDelete: (credentialId: string) => Promise<void> }) {
  const [credentialId, setCredentialId] = useState("");
  const [secret, setSecret] = useState("");
  const [backend, setBackend] = useState<VaultBackend>("platform");
  const [busy, setBusy] = useState(false);
  const portableReady = portableVaultStatus?.enabled && portableVaultStatus.unlocked;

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

  const remove = async () => {
    const backendLabel = backend === "portable" ? "encrypted portable vault" : "platform vault";
    if (!credentialId.trim() || !await confirmAction(`Delete credential “${credentialId.trim()}” from the ${backendLabel}?`)) return;
    setBusy(true);
    try {
      if (backend === "portable") await onPortableDelete(credentialId);
      else await onDelete(credentialId);
    } finally {
      setSecret("");
      setBusy(false);
    }
  };

  return <Modal label="Credential vault" onClose={close}><form className="credential-modal" onSubmit={save}>
    <div className="session-editor-heading"><div><span className="eyebrow">NATIVE SECURITY</span><h2>Credential vault</h2><p>Save an opaque reference. Stored secrets remain in native storage and are never listed or returned to React.</p></div><button type="button" className="icon-button" aria-label="Close credential vault" onClick={close}><X size={17} /></button></div>
    <div className="credential-modal-body">
      <label>Credential reference<input required data-initial-focus value={credentialId} onChange={(event) => setCredentialId(event.target.value)} placeholder="prod-bastion-password" autoComplete="off" /><small>Letters, numbers, dots, dashes, and underscores only.</small></label>
      <label>Secret<input required type="password" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder="Enter only for this explicit save" autoComplete="new-password" /><small>The field is cleared after the native operation. It is not persisted in app state.</small></label>
      <label>Storage backend<select value={backend} onChange={(event) => setBackend(event.target.value as VaultBackend)}><option value="platform">Platform secure store</option><option value="portable" disabled={!portableReady}>Encrypted portable vault{portableReady ? "" : " (unlock in Settings)"}</option></select></label>
      <PasswordSources />
    </div>
    <div className="credential-modal-note"><KeyRound size={14} /><span>{backend === "portable" ? "Encrypted portable storage uses the explicit unlock passphrase and is kept separate from the platform keyring." : "Uses macOS Keychain, Windows Credential Manager, or Linux Secret Service through Rust."} No vault operation runs until you confirm.</span></div>
    <div className="session-editor-footer"><button type="button" className="outline-button danger-button" onClick={() => void remove()} disabled={busy || !credentialId.trim() || (backend === "portable" && !portableReady)}><Trash2 size={14} /> Delete reference</button><div><button type="button" className="outline-button" onClick={close} disabled={busy}>Cancel</button><button type="submit" className="primary-button" disabled={busy || !credentialId.trim() || !secret || (backend === "portable" && !portableReady)}>{busy ? "Saving…" : "Save secret"}</button></div></div>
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

  return <Modal label="Command snippets" onClose={onClose}><section className="snippets-modal">
    <div className="session-editor-heading"><div><span className="eyebrow">COMMAND LIBRARY</span><h2>Snippets</h2><p>Preview, edit, then copy for a deliberate manual paste. Nothing runs automatically.</p></div><button type="button" className="icon-button" aria-label="Close snippets" onClick={onClose}><X size={17} /></button></div>
    <div className="snippet-layout">
      <aside className="snippet-list" aria-label="Saved snippets"><div className="snippet-list-heading"><span>{snippets.length} saved</span><button type="button" className="outline-button" onClick={() => { setSelectedId(null); setDraft(newSnippetRecord()); }}><Plus size={13} /> New</button></div>{snippets.length === 0 ? <p className="snippet-empty">No snippets yet. Start with a safe, reviewable command.</p> : snippets.map((snippet) => <button type="button" key={snippet.id} className={`snippet-list-item ${snippet.id === selectedId ? "selected" : ""}`} onClick={() => setSelectedId(snippet.id)}><strong>{snippet.title || "Untitled snippet"}</strong><small>{snippet.tags.join(" · ") || "No tags"}</small></button>)}</aside>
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
  if (action.kind === "sendText") return `Send text · ${action.text.trim() || "empty"}`;
  if (action.kind === "executeCommand") return `Execute command · ${action.command.trim() || "empty"}`;
  if (action.kind === "wait") return `Wait · ${action.milliseconds} ms`;
  if (action.kind === "sendKey") return `Send key · ${action.key}`;
  if (action.kind === "openSession") return "Open saved session";
  return "Switch workspace";
}

function MacrosModal({ initialDraft, macros, terminals, savedSessions, onClose, onSave, onDelete, onRun }: { initialDraft?: MacroRecord; macros: MacroRecord[]; terminals: WorkspaceTerminal[]; savedSessions: SavedSession[]; onClose: () => void; onSave: (record: MacroRecord) => Promise<void>; onDelete: (record: MacroRecord) => Promise<void>; onRun: (record: MacroRecord, targetIds: string[]) => Promise<void> }) {
  const [selectedId, setSelectedId] = useState<string | null>(initialDraft ? null : macros[0]?.id ?? null);
  const [draft, setDraft] = useState<MacroRecord>(() => initialDraft ?? newMacroRecord());
  const [targetIds, setTargetIds] = useState<string[]>(() => terminals.filter((terminal) => terminal.status === "connected" && hasTerminal(terminal.remoteProtocol)).map((terminal) => terminal.id));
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

  return <Modal label="Terminal macros" onClose={onClose}><section className="macros-modal">
    <div className="session-editor-heading"><div><span className="eyebrow">OPERATOR AUTOMATION</span><h2>Macros</h2><p>Run only after review and confirmation. Actions are bounded, visible, and cancellable.</p></div><button type="button" className="icon-button" aria-label="Close macros" onClick={onClose}><X size={17} /></button></div>
    <div className="macro-layout">
      <aside className="macro-list" aria-label="Saved macros"><div className="snippet-list-heading"><span>{macros.length} saved</span><button type="button" className="outline-button" onClick={() => { setSelectedId(null); setDraft(newMacroRecord()); }}><Plus size={13} /> New</button></div>{macros.length === 0 ? <p className="snippet-empty">No macros yet. Save a small, reviewable sequence.</p> : macros.map((record) => <button type="button" key={record.id} className={`snippet-list-item ${record.id === selectedId ? "selected" : ""}`} onClick={() => setSelectedId(record.id)}><strong>{record.title || "Untitled macro"}</strong><small>{record.actions.length} action{record.actions.length === 1 ? "" : "s"} · {record.tags.join(" · ") || "No tags"}</small></button>)}</aside>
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

  return <form className="macro-form" onSubmit={submit}><div className="snippet-form-heading"><div><span className="settings-section-label">{isNew ? "New macro" : "Edit macro"}</span><strong>{title.trim() || "Untitled macro"}</strong></div>{!isNew && <button type="button" className="session-action danger" onClick={() => void onDelete()} aria-label="Delete macro" title="Delete macro"><Trash2 size={14} /></button>}</div>
    <label>Title<input required value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Restart service safely" /></label>
    <label>Description<textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this sequence does" rows={2} /></label>
    <label>Tags<input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="ops, maintenance" /></label>
    <label>Approval policy<select value={approval} onChange={(event) => setApproval(event.target.value as MacroApprovalPolicy)}><option value="beforeRun">Confirm before run</option><option value="eachAction">Confirm every action</option></select><small>{approval === "eachAction" ? "A second confirmation appears before each action; cancelling stops the sequence." : "One explicit confirmation appears before the visible, cancellable sequence."}</small></label>
    <div className="macro-actions-heading"><span>Actions · {actions.length}/{MAX_MACRO_ACTIONS}</span><small>Each step runs in order and can be cancelled.</small></div>
    <div className="macro-actions-list">{actions.length === 0 && <div className="macro-empty">Add a typed action below. Saving or running an empty macro is blocked.</div>}{actions.map((action, index) => <MacroActionRow key={`${index}-${action.kind}`} index={index} action={action} savedSessions={savedSessions} terminals={terminals} onChange={updateAction} onRemove={removeAction} />)}</div>
    <div className="macro-add-actions"><button type="button" className="outline-button" onClick={() => addAction("sendText")} disabled={actionLimitReached}><Plus size={13} /> Text</button><button type="button" className="outline-button" onClick={() => addAction("executeCommand")} disabled={actionLimitReached}><Plus size={13} /> Command</button><button type="button" className="outline-button" onClick={() => addAction("sendKey")} disabled={actionLimitReached}><Plus size={13} /> Key</button><button type="button" className="outline-button" onClick={() => addAction("wait")} disabled={actionLimitReached}><Plus size={13} /> Wait</button><button type="button" className="outline-button" onClick={() => addAction("openSession")} disabled={actionLimitReached}><Plus size={13} /> Open</button><button type="button" className="outline-button" onClick={() => addAction("switchWorkspace")} disabled={actionLimitReached}><Plus size={13} /> Switch</button></div>
    <div className="macro-targets"><div className="macro-targets-heading"><span>Explicit targets</span><small>{readyTerminals.length} ready · {targets.length} selected</small></div>{readyTerminals.length === 0 ? <p>No connected terminal is ready for a macro run.</p> : readyTerminals.map((terminal) => <label key={terminal.id} className="macro-target"><input type="checkbox" checked={targets.includes(terminal.id)} onChange={() => onTargetsChange(targets.includes(terminal.id) ? targets.filter((id) => id !== terminal.id) : [...targets, terminal.id])} /><span>{terminal.label}</span><small>{terminal.remoteHost ?? "local"}</small></label>)}</div>
    <div className="macro-safety"><ShieldAlert size={14} /><span>{hasSessionActions ? "This macro can change session focus or open a saved session; confirmation is required at run time." : "Do not put passwords, tokens, or private keys in macro text. MobaRust never logs macro contents."}</span></div>
    <div className="snippet-form-footer"><span><ShieldCheck size={13} /> Review + confirm before run</span><div><button type="button" className="outline-button" onClick={() => onRun(current)} disabled={actions.length === 0 || targets.length === 0}><Play size={13} /> Run on selected</button><button type="submit" className="primary-button" disabled={actions.length === 0}><CheckCircle2 size={14} /> Save macro</button></div></div>
  </form>;
}

function MacroActionRow({ index, action, savedSessions, terminals, onChange, onRemove }: { index: number; action: MacroAction; savedSessions: SavedSession[]; terminals: WorkspaceTerminal[]; onChange: (index: number, action: MacroAction) => void; onRemove: (index: number) => void }) {
  return <div className="macro-action-row"><div className="macro-action-row-heading"><span>{String(index + 1).padStart(2, "0")} · {macroActionSummary(action)}</span><button type="button" className="session-action danger" onClick={() => onRemove(index)} aria-label={`Remove action ${index + 1}`} title="Remove action"><Trash2 size={13} /></button></div><label>Type<select value={action.kind} onChange={(event) => onChange(index, newMacroAction(event.target.value as MacroAction["kind"]))}><option value="sendText">Send text</option><option value="executeCommand">Execute command</option><option value="sendKey">Send key</option><option value="wait">Wait</option><option value="openSession">Open saved session</option><option value="switchWorkspace">Switch workspace</option></select></label>{action.kind === "sendText" && <label>Text<textarea value={action.text} onChange={(event) => onChange(index, { kind: "sendText", text: event.target.value })} rows={2} placeholder="Text sent exactly as entered" /></label>}{action.kind === "executeCommand" && <label>Command<textarea value={action.command} onChange={(event) => onChange(index, { kind: "executeCommand", command: event.target.value })} rows={2} placeholder="systemctl status app" /></label>}{action.kind === "sendKey" && <label>Key<select value={action.key} onChange={(event) => onChange(index, { kind: "sendKey", key: event.target.value as MacroKey })}><option value="enter">Enter</option><option value="escape">Escape</option><option value="tab">Tab</option><option value="backspace">Backspace</option><option value="ctrlC">Ctrl+C</option><option value="ctrlD">Ctrl+D</option><option value="arrowUp">Arrow up</option><option value="arrowDown">Arrow down</option><option value="arrowLeft">Arrow left</option><option value="arrowRight">Arrow right</option></select></label>}{action.kind === "wait" && <label>Milliseconds<input type="number" min="1" max="300000" value={action.milliseconds} onChange={(event) => onChange(index, { kind: "wait", milliseconds: Number(event.target.value) })} /></label>}{action.kind === "openSession" && <label>Saved session<select value={action.sessionId} onChange={(event) => onChange(index, { kind: "openSession", sessionId: event.target.value })}><option value="">Select a saved session</option>{savedSessions.map((session) => <option key={session.id} value={session.id}>{session.name} · {session.protocol}</option>)}</select></label>}{action.kind === "switchWorkspace" && <label>Workspace<select value={action.workspaceId} onChange={(event) => onChange(index, { kind: "switchWorkspace", workspaceId: event.target.value })}><option value="">Select a workspace</option>{terminals.map((terminal) => <option key={terminal.id} value={terminal.id}>{terminal.label}</option>)}</select></label>}</div>;
}

function BroadcastModal({ terminals, selectedIds, onClose, onToggle, onEnable }: {
  terminals: WorkspaceTerminal[];
  selectedIds: string[];
  onClose: () => void;
  onToggle: (id: string) => void;
  onEnable: () => string | void;
}) {
  const [enableError, setEnableError] = useState<string | null>(null);
  const ready = new Set(terminals.filter(({ status, remoteProtocol }) => status === "connected" && hasTerminal(remoteProtocol)).map(({ id }) => id));
  const firstReady = ready.values().next().value;
  const targetLabels = broadcastTargetLabels(terminals);
  const canEnable = selectedIds.length > 0 && selectedIds.every((id) => ready.has(id));
  return <Modal label="Broadcast input" onClose={onClose}>
    <form className="broadcast-modal" onSubmit={(event) => { event.preventDefault(); if (canEnable) setEnableError(onEnable() ?? null); }}>
      <div className="session-editor-heading">
        <div><h2>Broadcast input</h2><p>Space picks a terminal, the arrows move, Enter starts.</p></div>
        <button type="button" className="icon-button" aria-label="Close broadcast settings" onClick={onClose}><X size={17} /></button>
      </div>
      <div className="broadcast-warning"><ShieldAlert size={17} /><div>
        <strong>All selected terminals receive the same input.</strong>
        <span>Press <kbd>Esc</kbd> at any time to stop broadcast.</span>
      </div></div>
      <div className="macro-targets-heading"><span>{selectedIds.length} of {ready.size} selected</span><button type="button" className="outline-button" onClick={() => { setEnableError(null); terminals.forEach(({ id, remoteProtocol }) => { if (ready.has(id) && remoteProtocol && !selectedIds.includes(id)) onToggle(id); }); }}>Select all servers</button></div>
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
          <span title={targetLabels.get(terminal.id)}>{targetLabels.get(terminal.id)}</span>
          <small>{isReady ? (terminal.remoteHost ?? "Local shell") : terminal.remoteProtocol === "ftp" ? "Files only" : !hasTerminal(terminal.remoteProtocol) ? "Remote desktop" : terminal.status}</small>
        </label>;
      })}</div>
      <div className="session-editor-footer">
        <span className="remote-editor-safety" role={enableError ? "alert" : undefined}><ShieldCheck size={13} /> {enableError ?? (selectedIds.some((id) => !ready.has(id)) ? "Remove disconnected targets to begin." : "Input starts when you enable broadcast.")}</span>
        <div><button type="button" className="outline-button" onClick={onClose}>Cancel</button><button type="submit" className="primary-button" disabled={!canEnable}><Radio size={14} /> Enable broadcast</button></div>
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

  return <form className="snippet-form" onSubmit={submit}><div className="snippet-form-heading"><div><span className="settings-section-label">{isNew ? "New snippet" : "Edit snippet"}</span><strong>{title.trim() || "Untitled snippet"}</strong></div>{!isNew && <button type="button" className="session-action danger" onClick={() => void onDelete()} aria-label="Delete snippet" title="Delete snippet"><Trash2 size={14} /></button>}</div>
    <label>Title<input required value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Restart service" /></label>
    <label>Description<textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What this command is for" rows={2} /></label>
    <label>Command<textarea required value={command} onChange={(event) => setCommand(event.target.value)} placeholder="docker restart ${service}" rows={5} /></label>
    <div className="snippet-form-row"><label>Tags<input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="docker, ops" /></label><label>Variables<input value={variables} onChange={(event) => setVariables(event.target.value)} placeholder="service, host" /><small>Detected placeholders are included automatically.</small></label></div>
    <div className="snippet-preview"><div className="snippet-preview-heading"><span>Preview</span><small>{detectedVariables.length} variable{detectedVariables.length === 1 ? "" : "s"}</small></div>{detectedVariables.length > 0 && <div className="snippet-variable-grid">{detectedVariables.map((variable) => <label key={variable}>{variable}<input value={values[variable] ?? ""} onChange={(event) => setValues((current) => ({ ...current, [variable]: event.target.value }))} placeholder={`Value for ${variable}`} /></label>)}</div>}<pre>{rendered || "Your command preview will appear here."}</pre></div>
    <div className="snippet-form-footer"><span><ShieldCheck size={13} /> Manual review required</span><div><button type="button" className="outline-button" onClick={() => void onCopy(rendered)} disabled={!rendered.trim()}>Copy rendered</button><button type="submit" className="primary-button"><CheckCircle2 size={14} /> Save snippet</button></div></div>
  </form>;
}

function SessionEditor({ session, savedAccent, savedRunWithoutAsking, onClose, onSave, onDuplicate }: { session: SavedSession; savedAccent: SessionAccent; savedRunWithoutAsking: boolean; onClose: () => void; onSave: (original: SavedSession, session: SavedSession, accent: SessionAccent, runWithoutAsking: boolean) => Promise<void>; onDuplicate: (session: SavedSession) => Promise<string | null> }) {
  const [name, setName] = useState(session.name);
  const [hostname, setHostname] = useState(session.hostname);
  const [port, setPort] = useState(String(session.port));
  const [username, setUsername] = useState(session.username ?? "");
  const [accent, setAccent] = useState(savedAccent);
  const [folder, setFolder] = useState(session.folder ?? "");
  const [tags, setTags] = useState(session.tags.join(", "));
  const [startupDirectory, setStartupDirectory] = useState(session.startup_directory ?? "");
  const [startupCommand, setStartupCommand] = useState(session.startup_command ?? "");
  const [runWithoutAsking, setRunWithoutAsking] = useState(savedRunWithoutAsking);
  const [environmentText, setEnvironmentText] = useState(formatSessionEnvironment(session.environment ?? []));
  const [notes, setNotes] = useState(session.notes ?? "");
  const [favorite, setFavorite] = useState(session.favorite);
  const isSsh = session.protocol === "SSH";
  const isLocal = session.protocol === "LOCAL";
  const isRemoteDesktop = session.protocol === "RDP" || session.protocol === "VNC";
  const supportsStartup = isSsh || isLocal;
  const hasEndpoint = !isLocal && session.protocol !== "SERIAL";
  const isFtp = session.protocol === "FTP";
  const supportsUsername = isSsh || isRemoteDesktop;
  const [desktopDomain, setDesktopDomain] = useState(session.remote_desktop_profile?.domain ?? "");
  const [gatewayEndpoint, setGatewayEndpoint] = useState(session.remote_desktop_profile?.gateway?.endpoint ?? "");
  const [gatewayUsername, setGatewayUsername] = useState(session.remote_desktop_profile?.gateway?.username ?? "");
  const [gatewayCredentialRef, setGatewayCredentialRef] = useState(session.remote_desktop_profile?.gateway?.credential_ref ?? "");
  const [desktopWidth, setDesktopWidth] = useState(String(session.remote_desktop_profile?.width ?? 1280));
  const [desktopHeight, setDesktopHeight] = useState(String(session.remote_desktop_profile?.height ?? 720));
  const [desktopColorDepth, setDesktopColorDepth] = useState(String(session.remote_desktop_profile?.color_depth ?? 32));
  const [desktopClipboardEnabled, setDesktopClipboardEnabled] = useState((session.remote_desktop_profile?.clipboard_enabled ?? false));
  const [vncQuality, setVncQuality] = useState<NonNullable<SavedSession["remote_desktop_profile"]>["vnc_quality"]>(session.remote_desktop_profile?.vnc_quality ?? "balanced");
  const [allowInsecureVnc, setAllowInsecureVnc] = useState(session.remote_desktop_profile?.allow_insecure_vnc ?? false);
  const [desktopReconnectEnabled, setDesktopReconnectEnabled] = useState(session.remote_desktop_profile?.reconnect_enabled ?? true);
  const [desktopReconnectAttempts, setDesktopReconnectAttempts] = useState(String(session.remote_desktop_profile?.reconnect_attempts ?? 3));
  const [authKind, setAuthKind] = useState<"agent" | "password" | "privateKey" | "keyboardInteractive" | "keyboardInteractivePrompt">(
    session.auth.kind === "none" ? "agent" : session.auth.kind,
  );
  const [credentialRef, setCredentialRef] = useState(
    session.auth.kind === "password" || session.auth.kind === "keyboardInteractive" || session.auth.kind === "privateKey"
      ? session.auth.credentialRef ?? ""
      : "",
  );
  const [keyRef, setKeyRef] = useState(session.auth.kind === "privateKey" ? session.auth.keyRef : "");
  const [serverAliveInterval, setServerAliveInterval] = useState(session.server_alive_interval?.toString() ?? "");
  const [proxy, setProxy] = useState(() => proxyDraft(session.options?.ssh?.proxy));
  const [sshOptions, setSshOptions] = useState<SshOptions>(session.options?.ssh ?? {});
  const [ftp, setFtp] = useState<FtpForm>({ ...NEW_FTP, ...session.options?.ftp, username: session.username ?? "", credentialId: session.auth.kind === "password" ? session.auth.credentialRef : "" });
  const [authError, setAuthError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [copyResult, setCopyResult] = useState<{ message: string; error: boolean } | null>(null);

  const duplicate = async () => {
    setCopying(true);
    setCopyResult(null);
    try {
      const saved = await onDuplicate(session);
      if (saved) setCopyResult({ message: `Saved copy “${saved}”.`, error: false });
    } catch (error) {
      setCopyResult({ message: `Could not duplicate the saved profile. ${String(error)}`, error: true });
    } finally {
      setCopying(false);
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || copying) return;
    setSaveError(null);
    const normalizedTags = [...new Set(tags.split(",").map((tag) => tag.trim()).filter(Boolean))];
    let auth = session.auth;
    const parsedPort = Number(port);
    if (hasEndpoint && (!hostname.trim() || !Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535)) {
      setSaveError("Enter a host and a port between 1 and 65535.");
      return;
    }
    const parsedServerAliveInterval = serverAliveInterval.trim() ? Number(serverAliveInterval) : null;
    let environment = session.environment ?? [];
    if (supportsStartup || isRemoteDesktop) setAuthError(null);
    if (supportsStartup) {
      try {
        environment = parseSessionEnvironment(environmentText);
      } catch (error) {
        setAuthError(error instanceof Error ? error.message : "The session environment is invalid.");
        return;
      }
    }
    if (isSsh) {
      if (parsedServerAliveInterval !== null && (!Number.isInteger(parsedServerAliveInterval) || parsedServerAliveInterval < 0 || parsedServerAliveInterval > MAX_SERVER_ALIVE_INTERVAL_SECONDS)) {
        setAuthError(`The keepalive interval must be a whole number between 0 and ${MAX_SERVER_ALIVE_INTERVAL_SECONDS} seconds.`);
        return;
      }
      if (authKind === "password" || authKind === "keyboardInteractive") {
        if (!credentialRef.trim()) {
          setAuthError("Enter an opaque vault credential reference.");
          return;
        }
        auth = { kind: authKind, credentialRef: credentialRef.trim() };
      } else if (authKind === "privateKey") {
        if (!keyRef.trim()) {
          setAuthError("Enter the private-key path or reference. MobaRust will not read it while editing.");
          return;
        }
        auth = { kind: "privateKey", keyRef, credentialRef: credentialRef.trim() || null };
      } else {
        auth = { kind: authKind === "keyboardInteractivePrompt" ? "keyboardInteractivePrompt" : "agent" };
      }
    }
    let options = session.options;
    if (isSsh) {
      try {
        options = { ...options, ssh: { ...sshOptions, proxy: proxyFromDraft(proxy) } };
      } catch (error) {
        setAuthError(error instanceof Error ? error.message : String(error));
        return;
      }
    }
    if (isFtp) {
      auth = ftp.credentialId.trim() ? { kind: "password", credentialRef: ftp.credentialId.trim() } : { kind: "none" };
      options = { ...options, ftp: { security: ftp.security, trusted_certificate: ftp.security === "none" ? undefined : ftp.trusted_certificate } };
    }
    let remoteDesktopProfile = session.remote_desktop_profile;
    if (isRemoteDesktop) {
      const parsedProfile = parseRemoteDesktopProfile(session.protocol === "RDP" ? "RDP" : "VNC", {
        domain: desktopDomain,
        gatewayEndpoint,
        gatewayUsername,
        gatewayCredentialRef,
        width: desktopWidth,
        height: desktopHeight,
        colorDepth: desktopColorDepth,
        vncQuality,
        clipboardEnabled: desktopClipboardEnabled,
        allowInsecureVnc,
        reconnectEnabled: desktopReconnectEnabled,
        reconnectAttempts: desktopReconnectAttempts,
      });
      if (!parsedProfile.ok) {
        setAuthError(parsedProfile.error);
        return;
      }
      remoteDesktopProfile = parsedProfile.profile;
    }
    const updated = {
      ...session,
      name: name.trim(),
      hostname: hasEndpoint ? hostname.trim() : session.hostname,
      port: hasEndpoint ? parsedPort : session.port,
      username: isFtp ? ftp.username.trim() || "anonymous" : supportsUsername ? username.trim() || null : session.username,
      folder: folder.trim() || null,
      tags: normalizedTags,
      favorite,
      startup_directory: startupDirectory.trim() ? startupDirectory : null,
      startup_command: supportsStartup ? startupCommand.trim() || null : session.startup_command,
      notes: notes.trim() || null,
      environment,
      auth,
      remote_desktop_profile: remoteDesktopProfile,
      options,
      server_alive_interval: isSsh ? parsedServerAliveInterval : session.server_alive_interval ?? null,
    };
    setSaving(true);
    try {
      await onSave(session, updated, accent, runWithoutAsking);
    } catch (error) {
      setSaveError(String(error));
    } finally {
      setSaving(false);
    }
  };

  const endpoint = session.username ? `${session.username}@${session.hostname}:${session.port}` : `${session.hostname}:${session.port}`;
  const authLabel = isSsh
    ? authKind === "keyboardInteractivePrompt" ? "Ask each SSH challenge" : authKind === "agent" ? "SSH agent" : authKind === "password" ? "Vault credential reference" : authKind === "keyboardInteractive" ? "Keyboard-interactive vault response" : "Private key reference"
    : session.auth.kind === "keyboardInteractivePrompt" ? "Ask each SSH challenge" : session.auth.kind === "none" ? "No authentication" : session.auth.kind === "agent" ? "SSH agent" : session.auth.kind === "password" ? "Vault credential reference" : session.auth.kind === "keyboardInteractive" ? "Keyboard-interactive vault response" : "Private key reference";

  return (
    <Modal label={`Edit ${session.name}`} onClose={() => { if (!saving) onClose(); }}>
      <form className="session-editor" onSubmit={(event) => void submit(event)}>
        <div className="session-editor-heading">
          <div>
            <span className="eyebrow">SESSION / METADATA</span>
            <h2>Edit session</h2>
            <p>Organize this profile and change only opaque credential references. Secret material stays native.</p>
          </div>
          <div className="session-editor-heading-actions">
            <button type="button" className="outline-button" disabled={saving || copying || !IS_TAURI} onClick={() => void duplicate()}><Copy size={14} /> Duplicate saved profile</button>
            <button type="button" className="icon-button" aria-label="Close session editor" onClick={onClose} disabled={saving}><X size={17} /></button>
          </div>
        </div>

        {copyResult && <div className={copyResult.error ? "connect-error-inline" : "workspace-notice"} role={copyResult.error ? "alert" : "status"}>{copyResult.message}</div>}
        <div className="session-editor-summary">
          <div><span>Protocol</span><strong>{session.protocol}</strong></div>
          <div><span>Endpoint</span><strong>{endpoint}</strong></div>
          <div><span>Authentication</span><strong>{authLabel}</strong></div>
        </div>

        <div className="session-editor-grid">
          <label className="quick-connect-wide">
            Session name
            <input data-initial-focus required value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          {hasEndpoint && <label>
            Host / IP
            <input required value={hostname} onChange={(event) => setHostname(event.target.value)} placeholder="192.168.1.10" />
          </label>}
          {hasEndpoint && <label>
            Port
            <input required inputMode="numeric" value={port} onChange={(event) => setPort(event.target.value.replace(/\D/g, ""))} />
          </label>}
          {supportsUsername && <label>
            Username
            <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" />
          </label>}
          <label>
            Folder
            <input value={folder} onChange={(event) => setFolder(event.target.value)} placeholder="Production" />
          </label>
          <label>
            Tags
            <input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="prod, bastion" />
            <small>Separate tags with commas.</small>
          </label>
          <label>Session color<select value={accent} onChange={(event) => setAccent(event.target.value as SessionAccent)}>{Object.entries(sessionAccentOptions).map(([id, option]) => <option key={id} value={id}>{option.label}</option>)}</select><small>Marks the saved profile and its tabs on this device.</small></label>
          {!isFtp && <label>
            Startup directory <span className="optional">optional</span>
            <input value={startupDirectory} onChange={(event) => setStartupDirectory(event.target.value)} placeholder={isLocal ? "~ (home folder)" : "Home folder"} />
          </label>}
          {!isFtp && <label>
            Startup command <span className="optional">optional</span>
            <input value={startupCommand} onChange={(event) => setStartupCommand(event.target.value)} placeholder="htop" />
            <small>{runWithoutAsking ? "Runs as soon as this session opens." : "Runs when this session opens, after you confirm it."}</small>
          </label>}
          {supportsStartup && <label className="quick-connect-wide quick-connect-check-row">
            <input type="checkbox" checked={runWithoutAsking} disabled={!startupCommand.trim()} onChange={(event) => setRunWithoutAsking(event.target.checked)} />
            <span>Run the startup command without asking <small>on this computer, until the command changes</small></span>
          </label>}
          <label className="quick-connect-wide">
            Notes <span className="optional">optional</span>
            <textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Operational notes" rows={3} />
          </label>
        </div>

        {isFtp && <div className="session-editor-auth">
          <span className="settings-section-label">FTP connection</span>
          <div className="session-editor-grid"><FtpFields form={ftp} onChange={setFtp} onPort={(value) => setPort(String(value))} /></div>
        </div>}

        {isRemoteDesktop && <div className="session-editor-auth">
          <span className="settings-section-label">Remote desktop parameters</span>
          <div className="session-editor-grid">
            {session.protocol === "RDP" && <label>
              Domain <span className="optional">optional</span>
              <input value={desktopDomain} onChange={(event) => setDesktopDomain(event.target.value)} placeholder="WORKGROUP" />
              <small>Passed as RDP session metadata; credentials remain opaque references.</small>
            </label>}
            {session.protocol === "RDP" && <>
              <label>
                Gateway endpoint <span className="optional">optional · host:port</span>
                <input value={gatewayEndpoint} onChange={(event) => setGatewayEndpoint(event.target.value)} placeholder="rdg.example.com:443" />
                <small>Explicit RDS gateway only; no ambient system gateway settings are read.</small>
              </label>
              <label>
                Gateway username <span className="optional">required with gateway</span>
                <input value={gatewayUsername} onChange={(event) => setGatewayUsername(event.target.value)} placeholder="gateway-user" />
              </label>
              <label className="quick-connect-wide">
                Gateway credential reference <span className="optional">required with gateway</span>
                <input value={gatewayCredentialRef} onChange={(event) => setGatewayCredentialRef(event.target.value)} placeholder="rdg-password" autoComplete="off" />
                <small>Separate opaque vault reference; it is delivered in a distinct native credential frame.</small>
              </label>
            </>}
            <label>
              Width
              <input type="number" min="320" max="16384" value={desktopWidth} onChange={(event) => setDesktopWidth(event.target.value)} />
            </label>
            <label>
              Height
              <input type="number" min="200" max="16384" value={desktopHeight} onChange={(event) => setDesktopHeight(event.target.value)} />
            </label>
            {session.protocol === "RDP" && <label>
              Color depth
              <select value={desktopColorDepth} onChange={(event) => setDesktopColorDepth(event.target.value)}>
                <option value="16">16-bit</option>
                <option value="32">32-bit</option>
              </select>
              <small>Only the candidate’s validated 16/32-bit modes are accepted.</small>
            </label>}
            {session.protocol === "VNC" && <label>
              Quality profile
              <select value={vncQuality ?? "balanced"} onChange={(event) => setVncQuality(event.target.value as NonNullable<SavedSession["remote_desktop_profile"]>["vnc_quality"])}>
                <option value="balanced">Balanced</option>
                <option value="low-latency">Low latency</option>
                <option value="low-bandwidth">Low bandwidth</option>
              </select>
              <small>Controls client-side encoding preference and refresh cadence.</small>
            </label>}
            {session.protocol === "VNC" && <label className="quick-connect-wide quick-connect-check-row">
              <input type="checkbox" checked={allowInsecureVnc} onChange={(event) => setAllowInsecureVnc(event.target.checked)} />
              <span>Allow unencrypted VNC over TCP <small>explicit opt-in · use an SSH tunnel or TLS-capable VNC server when possible</small></span>
            </label>}
            {session.protocol === "VNC" && <label className="quick-connect-wide quick-connect-check-row">
              <input type="checkbox" checked={desktopClipboardEnabled} onChange={(event) => setDesktopClipboardEnabled(event.target.checked)} />
              <span>Enable clipboard redirection <small>opt-in · local Latin-1 helper path</small></span>
            </label>}
            <label className="quick-connect-wide quick-connect-check-row">
              <input type="checkbox" checked={desktopReconnectEnabled} onChange={(event) => setDesktopReconnectEnabled(event.target.checked)} />
              <span>Reconnect after connection loss <small>bounded and cancellable</small></span>
            </label>
            <label>
              Reconnect attempts
              <input type="number" min="0" max="10" step="1" value={desktopReconnectAttempts} onChange={(event) => setDesktopReconnectAttempts(event.target.value)} />
              <small>0–10 retries after an active connection is lost.</small>
            </label>
          </div>
          <div className="credential-modal-note"><ShieldCheck size={14} /><span>{session.protocol === "RDP" ? "RDP audio redirection remains disabled until a reviewed native backend exists." : "VNC keeps server-side resize and transport security capability-dependent; unsupported behavior is reported."}</span></div>
          {authError && <div className="connect-error-inline" role="alert">{authError}</div>}
        </div>}

        {isSsh && <div className="session-editor-auth">
          <span className="settings-section-label">SSH authentication</span>
          <div className="session-editor-grid">
            <label className="quick-connect-wide">
              Keepalive interval <span className="optional">optional · seconds</span>
              <input type="number" min="0" max={MAX_SERVER_ALIVE_INTERVAL_SECONDS} step="1" value={serverAliveInterval} placeholder="15" onChange={(event) => setServerAliveInterval(event.target.value)} />
              <small>Leave blank for the 15-second default. Enter 0 to disable keepalives.</small>
            </label>
            <label className="quick-connect-wide">
              Remote environment <span className="optional">optional · NAME=value per line</span>
              <textarea value={environmentText} onChange={(event) => setEnvironmentText(event.target.value)} placeholder={'TERM=xterm-256color\nLANG=C.UTF-8'} rows={4} />
              <small>Applied only to this SSH shell. These values are session configuration, not vault secrets; do not put passwords or tokens here.</small>
            </label>
            <label className="quick-connect-wide">
              Method
              <select value={authKind} onChange={(event) => { setAuthKind(event.target.value as typeof authKind); setAuthError(null); }}>
                <option value="agent">Local SSH agent</option>
                <option value="privateKey">Private key path</option>
                <option value="password">Vault password reference</option>
                <option value="keyboardInteractive">Keyboard-interactive vault response</option>
                <option value="keyboardInteractivePrompt">Keyboard-interactive · ask each challenge</option>
              </select>
            </label>
            {authKind === "privateKey" && <label className="quick-connect-wide">
              Private key path or reference
              <input value={keyRef} onChange={(event) => setKeyRef(event.target.value)} placeholder="path or approved key reference" />
              <small>Only this non-secret path crosses IPC. The key file is never opened by the editor.</small>
            </label>}
            {(authKind === "password" || authKind === "keyboardInteractive" || authKind === "privateKey") && <label className="quick-connect-wide">
              {authKind === "privateKey" ? "Passphrase credential reference" : authKind === "keyboardInteractive" ? "Response credential reference" : "Credential reference"}
              <input value={credentialRef} onChange={(event) => setCredentialRef(event.target.value)} placeholder="ops-password" />
              <small>Opaque identifier only; the secret is retrieved inside Rust when connecting.</small>
            </label>}
            {(authKind === "password" || authKind === "keyboardInteractive" || authKind === "privateKey") && <div className="quick-connect-wide"><PasswordPicker onPick={(item) => setCredentialRef(item.credentialId)} /></div>}
            <ProxyFields draft={proxy} onChange={setProxy} />
            <SshSwitches options={sshOptions} onChange={setSshOptions} />
            <details className="quick-connect-wide" open={(sshOptions.forwards?.length ?? 0) > 0}><summary>Port forwards{sshOptions.forwards?.length ? ` · ${sshOptions.forwards.length}` : ""}</summary>
              <ForwardList forwards={sshOptions.forwards ?? []} onChange={(forwards) => setSshOptions({ ...sshOptions, forwards: forwards.length > 0 ? forwards : undefined })} />
            </details>
          </div>
          {authError && <div className="connect-error-inline" role="alert">{authError}</div>}
          <div className="credential-modal-note"><ShieldCheck size={14} /><span>No password, passphrase, private-key bytes, or agent material is displayed or persisted here.</span></div>
        </div>}

        {saveError && <div className="connect-error-inline" role="alert">{saveError}</div>}
        <div className="session-editor-footer">
          <button type="button" className={`favorite-toggle ${favorite ? "selected" : ""}`} onClick={() => setFavorite((value) => !value)}><Star size={14} fill={favorite ? "currentColor" : "none"} /> {favorite ? "Favorite" : "Add to favorites"}</button>
          <div><button type="button" className="outline-button" onClick={onClose} disabled={saving}>Cancel</button><button type="submit" className="primary-button" disabled={saving || copying || !IS_TAURI}><CheckCircle2 size={14} /> {saving ? "Saving…" : "Save changes"}</button></div>
        </div>
      </form>
    </Modal>
  );
}

/** What can open again by itself: saved sessions and plain local shells, never hosts or credentials. */
const restorableTabs = (tabs: readonly WorkspaceTerminal[]): RestorableTab[] => tabs.flatMap((terminal): RestorableTab[] => {
  const savedId = terminal.savedId ?? terminal.profileId;
  if (savedId) return [{ savedId, label: terminal.label }];
  const target = terminal.localTarget;
  if (terminal.webUrl || terminal.remoteProtocol || target.type !== "default" || target.environment?.length || target.startupCommand) return [];
  return [{ shell: target.shell, cwd: target.cwd, label: terminal.label }];
}).slice(0, 20);

function SettingsModal({ settings, colorTheme, terminalAppearance, error, portableVaultStatus, onClose, onSave, onReset, onExport, onImport, onExportDiagnostics, onPortableCreate, onPortableUnlock, onPortableLock }: { settings: AppSettings; colorTheme: ColorTheme; terminalAppearance: TerminalPreferences; error: string | null; portableVaultStatus: PortableVaultStatus | null; onClose: () => void; onSave: (settings: AppSettings, appearance: TerminalPreferences, language: Language, checkUpdates: boolean) => void; onReset: () => void; onExport: () => Promise<void>; onImport: () => Promise<void>; onExportDiagnostics: () => Promise<void>; onPortableCreate: (passphrase: string) => Promise<void>; onPortableUnlock: (passphrase: string) => Promise<void>; onPortableLock: () => Promise<void> }) {
  const [theme, setTheme] = useState(settings.general.theme);
  const [language, setLanguage] = useState(savedLanguage);
  const [checkUpdates, setCheckUpdates] = useState(() => readUiPref(UPDATE_CHECK_PREF) !== "off");
  const [confirmMultilinePaste, setConfirmMultilinePaste] = useState(settings.general.confirmMultilinePaste);
  const [fontSize, setFontSize] = useState(String(settings.appearance.fontSize));
  const [appearance, setAppearance] = useState(terminalAppearance);
  const [scrollbackLines, setScrollbackLines] = useState(String(settings.terminal.scrollbackLines));
  const [cursorBlink, setCursorBlink] = useState(settings.terminal.cursorBlink);
  const [copyOnSelect, setCopyOnSelect] = useState(settings.terminal.copyOnSelect);
  const [keyboard, setKeyboard] = useState(settings.keyboard);
  const [reconnectEnabled, setReconnectEnabled] = useState(settings.ssh.reconnectEnabled);
  const [reconnectAttempts, setReconnectAttempts] = useState(String(settings.ssh.reconnectAttempts));
  const [connectTimeoutMs, setConnectTimeoutMs] = useState(String(settings.ssh.connectTimeoutMs));
  const [diagnosticTimeoutMs, setDiagnosticTimeoutMs] = useState(String(settings.network.diagnosticTimeoutMs));
  const [scanConcurrency, setScanConcurrency] = useState(String(settings.network.scanConcurrency));
  const [portablePassphrase, setPortablePassphrase] = useState("");
  const [portableBusy, setPortableBusy] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);

  useEffect(() => { errorRef.current?.focus(); }, [error]);

  const close = () => {
    setPortablePassphrase("");
    onClose();
  };

  const runPortableAction = async (action: (passphrase: string) => Promise<void>) => {
    if (!portablePassphrase) return;
    setPortableBusy(true);
    try {
      await action(portablePassphrase);
    } finally {
      setPortablePassphrase("");
      setPortableBusy(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSave({
      general: { theme, confirmMultilinePaste },
      appearance: { fontSize: Number(fontSize) },
      terminal: { scrollbackLines: Number(scrollbackLines), cursorBlink, copyOnSelect },
      keyboard,
      ssh: { reconnectEnabled, reconnectAttempts: Number(reconnectAttempts), connectTimeoutMs: Number(connectTimeoutMs) },
      network: { diagnosticTimeoutMs: Number(diagnosticTimeoutMs), scanConcurrency: Number(scanConcurrency) },
    }, appearance, language, checkUpdates);
  };

  return (
    <Modal label="Settings" onClose={close}>
      <form className="settings-modal" onSubmit={submit}>
        <div className="session-editor-heading">
          <div>
            <span className="eyebrow">MOBA / SETTINGS</span>
            <h2>Workspace settings</h2>
            <p>Typed, validated preferences. Secrets and credential material are not stored here.</p>
          </div>
          <button type="button" className="icon-button" aria-label="Close settings" onClick={close}><X size={17} /></button>
        </div>

        <div className="settings-section">
          <span className="settings-section-label">Keyboard shortcuts</span>
          <div className="settings-grid">
            <label>New terminal<input value={keyboard.newTerminal} onChange={(event) => setKeyboard((current) => ({ ...current, newTerminal: event.target.value }))} placeholder="Mod+N" /><small>Use `Mod` for Cmd on macOS or Ctrl elsewhere.</small></label>
            <label>Quick connect<input value={keyboard.quickConnect} onChange={(event) => setKeyboard((current) => ({ ...current, quickConnect: event.target.value }))} placeholder="Mod+K" /></label>
            <label>Command palette<input value={keyboard.commandPalette} onChange={(event) => setKeyboard((current) => ({ ...current, commandPalette: event.target.value }))} placeholder="Mod+Shift+P" /></label>
            <label>Close tab<input value={keyboard.closeTab} onChange={(event) => setKeyboard((current) => ({ ...current, closeTab: event.target.value }))} placeholder="Mod+W" /></label>
            <label>Next tab<input value={keyboard.nextTab} onChange={(event) => setKeyboard((current) => ({ ...current, nextTab: event.target.value }))} placeholder="Ctrl+Tab" /></label>
            <label>Previous tab<input value={keyboard.previousTab} onChange={(event) => setKeyboard((current) => ({ ...current, previousTab: event.target.value }))} placeholder="Ctrl+Shift+Tab" /></label>
            <label>Split right<input value={keyboard.splitRight} onChange={(event) => setKeyboard((current) => ({ ...current, splitRight: event.target.value }))} placeholder="Mod+Shift+ArrowRight" /></label>
            <label>Split down<input value={keyboard.splitDown} onChange={(event) => setKeyboard((current) => ({ ...current, splitDown: event.target.value }))} placeholder="Mod+Shift+ArrowDown" /></label>
            <label>Focus pane<input value={keyboard.focusPane} onChange={(event) => setKeyboard((current) => ({ ...current, focusPane: event.target.value }))} placeholder="Mod+1" /></label>
            <label>Search terminal<input value={keyboard.searchTerminal} onChange={(event) => setKeyboard((current) => ({ ...current, searchTerminal: event.target.value }))} placeholder="Mod+F" /></label>
            <label>Toggle sidebar<input value={keyboard.toggleSidebar} onChange={(event) => setKeyboard((current) => ({ ...current, toggleSidebar: event.target.value }))} placeholder="Mod+Shift+B" /></label>
            <label>Open macros<input value={keyboard.openMacros} onChange={(event) => setKeyboard((current) => ({ ...current, openMacros: event.target.value }))} placeholder="Mod+Shift+M" /></label>
            <label>Disable broadcast<input value={keyboard.emergencyBroadcastDisable} onChange={(event) => setKeyboard((current) => ({ ...current, emergencyBroadcastDisable: event.target.value }))} placeholder="Escape" /><small>Escape remains a universal safety cancel.</small></label>
          </div>
          <small className="settings-section-note">Shortcuts use `+`-separated tokens: `Mod`, `Ctrl`, `Alt`, `Shift`, letters, `Tab`, arrows, and other named navigation keys. Collisions are rejected.</small>
        </div>

        <div className="settings-section">
          <span className="settings-section-label">General & appearance</span>
          <div className="settings-grid">
            <label>Theme<select value={theme} onChange={(event) => setTheme(event.target.value as AppSettings["general"]["theme"])}><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></select></label>
            <label>Language<select value={language} onChange={(event) => setLanguage(asLanguage(event.target.value))}>{Object.entries(LANGUAGES).map(([id, name]) => <option key={id} value={id} lang={id}>{name}</option>)}</select><small>MobaRust offers to restart after you save.</small></label>
            <label>Font size<input type="number" min="8" max="32" value={fontSize} onChange={(event) => setFontSize(event.target.value)} /><small>8–32 px.</small></label>
            <label>Terminal font<select value={appearance.font} onChange={(event) => setAppearance((current) => ({ ...current, font: event.target.value as TerminalAppearance["font"] }))}>{Object.entries(terminalFonts).map(([id, font]) => <option key={id} value={id}>{font.label}</option>)}</select></label>
            <label>Terminal palette<select value={appearance.palette} onChange={(event) => setAppearance((current) => ({ ...current, palette: event.target.value as TerminalAppearance["palette"] }))}>{Object.entries(terminalPaletteLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            <label>Scrollback lines<input type="number" min="100" max="100000" value={scrollbackLines} onChange={(event) => setScrollbackLines(event.target.value)} /><small>100–100,000 lines.</small></label>
            <label className="settings-check"><input type="checkbox" checked={cursorBlink} onChange={(event) => setCursorBlink(event.target.checked)} /> Cursor blink</label>
            <label className="settings-check"><input type="checkbox" checked={copyOnSelect} onChange={(event) => setCopyOnSelect(event.target.checked)} /> Selecting text copies it</label>
            <label className="settings-check"><input type="checkbox" checked={appearance.rightClickPaste} onChange={(event) => setAppearance((current) => ({ ...current, rightClickPaste: event.target.checked }))} /> Right-click pastes (Ctrl + right-click opens the menu)</label>
            <label className="settings-check"><input type="checkbox" checked={confirmMultilinePaste} onChange={(event) => setConfirmMultilinePaste(event.target.checked)} /> Confirm multiline paste</label>
            {RELEASES && <label className="settings-check"><input type="checkbox" checked={checkUpdates} onChange={(event) => setCheckUpdates(event.target.checked)} /> Look for a new version once a day</label>}
          </div>
        </div>

        <HighlightSettingsFields value={appearance.highlight} theme={terminalThemes[appearance.palette === "follow" ? colorTheme : appearance.palette]} onChange={(highlight) => setAppearance((current) => ({ ...current, highlight }))} />

        <div className="settings-section">
          <span className="settings-section-label">SSH resilience</span>
          <div className="settings-grid">
            <label className="settings-check"><input type="checkbox" checked={reconnectEnabled} onChange={(event) => setReconnectEnabled(event.target.checked)} /> Enable bounded reconnect</label>
            <label>Reconnect attempts<input type="number" min="0" max="10" value={reconnectAttempts} onChange={(event) => setReconnectAttempts(event.target.value)} /><small>0–10 attempts.</small></label>
            <label>Connect timeout ms<input type="number" min="100" max="60000" value={connectTimeoutMs} onChange={(event) => setConnectTimeoutMs(event.target.value)} /></label>
          </div>
          <small className="settings-section-note">Open connections use these after you reconnect them.</small>
        </div>

        <div className="settings-section">
          <span className="settings-section-label">Network diagnostics</span>
          <div className="settings-grid">
            <label>Default timeout ms<input type="number" min="50" max="60000" value={diagnosticTimeoutMs} onChange={(event) => setDiagnosticTimeoutMs(event.target.value)} /></label>
            <label>Default scan concurrency<input type="number" min="1" max="128" value={scanConcurrency} onChange={(event) => setScanConcurrency(event.target.value)} /><small>1–128 bounded checks.</small></label>
          </div>
        </div>

        <div className="settings-section">
          <span className="settings-section-label">Portable encrypted vault</span>
          <div className="settings-grid settings-vault-grid">
            <div className="settings-vault-status"><strong>{portableVaultStatus?.enabled ? portableVaultStatus.unlocked ? "Unlocked" : portableVaultStatus.exists ? "Locked" : "Not created" : "Unavailable"}</strong><small>{portableVaultStatus?.enabled ? `File: ${portableVaultStatus.path}` : "Portable mode activates only when portable.flag is beside the executable."}</small></div>
            <label>Unlock passphrase<input type="password" value={portablePassphrase} onChange={(event) => setPortablePassphrase(event.target.value)} autoComplete="new-password" placeholder="Required for explicit vault action" /><small>Cleared after the native operation; never returned to React.</small></label>
            <div className="settings-vault-actions">{portableVaultStatus?.enabled && !portableVaultStatus.unlocked && portableVaultStatus.exists ? <button type="button" className="outline-button" onClick={() => void runPortableAction(onPortableUnlock)} disabled={portableBusy || !portablePassphrase}>Unlock</button> : null}{portableVaultStatus?.enabled && !portableVaultStatus.unlocked && !portableVaultStatus.exists ? <button type="button" className="outline-button" onClick={() => void runPortableAction(onPortableCreate)} disabled={portableBusy || !portablePassphrase}>Create encrypted vault</button> : null}{portableVaultStatus?.unlocked && <button type="button" className="outline-button danger-button" onClick={() => void onPortableLock()} disabled={portableBusy}>Lock vault</button>}</div>
          </div>
        </div>

        <div className="settings-section settings-diagnostics-export">
          <span className="settings-section-label">Support diagnostics</span>
          <p className="settings-section-note">Download runtime metadata for troubleshooting. The report excludes sessions, hosts, commands, logs, local paths, environment values, and credentials.</p>
          <button type="button" className="outline-button" onClick={() => void onExportDiagnostics()}><Download size={14} /> Export sanitized diagnostics</button>
        </div>

        {error && <div ref={errorRef} className="connect-error-inline" role="alert" tabIndex={-1}>{error}</div>}

        <div className="session-editor-footer">
          <div className="settings-footer-left"><button type="button" className="outline-button" onClick={onReset}>Reset defaults</button><button type="button" className="outline-button" onClick={() => void onImport()}>Import settings</button><button type="button" className="outline-button" onClick={() => void onExport()}>Export settings</button></div>
          <div><button type="button" className="outline-button" onClick={close}>Cancel</button><button type="submit" className="primary-button"><CheckCircle2 size={14} /> Save settings</button></div>
        </div>
      </form>
    </Modal>
  );
}

function splitHostQuery(query: string): { username: string; host: string } {
  const at = query.lastIndexOf("@");
  return at > 0 ? { username: query.slice(0, at), host: query.slice(at + 1) } : { username: "", host: query };
}

const DEFAULT_PORTS: Readonly<Partial<Record<NewSessionType, string>>> = { ssh: "22", telnet: "23", rdp: "3389", vnc: "5900", ftp: "21" };

function QuickConnectDialog({ initialHost = "", error, allowBrowser = false, startType, onSwitchType, onOpenWeb, onClose, onConnectFtp, onConnectSsh, onConnectTelnet, onConnectSerial, onConnectRemoteDesktop }: { initialHost?: string; error: string | null; allowBrowser?: boolean; startType: NewSessionType; onSwitchType: (type: NewSessionType) => void; onOpenWeb?: (url: string, title: string) => void; onClose: () => void; onConnectFtp: (request: FtpConnectRequest) => void; onConnectSsh: (request: SshConnectRequest) => void; onConnectTelnet: (request: TelnetConnectRequest) => void; onConnectSerial: (request: SerialConnectRequest) => void; onConnectRemoteDesktop: (request: RemoteDesktopConnectRequest) => void }) {
  const hostInput = useRef<HTMLInputElement>(null);
  const [uri, setUri] = useState("");
  const [uriError, setUriError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [host, setHost] = useState(() => splitHostQuery(initialHost.trim()).host);
  const [port, setPort] = useState(DEFAULT_PORTS[startType] ?? "22");
  const [username, setUsername] = useState(() => splitHostQuery(initialHost.trim()).username);
  const [protocol, setProtocol] = useState<Exclude<NewSessionType, "kubernetes" | "wsl">>(startType === "kubernetes" || startType === "wsl" ? "ssh" : startType);
  const [webUrl, setWebUrl] = useState("");
  const [webName, setWebName] = useState("");
  const [webSave, setWebSave] = useState(true);
  const [webFolder, setWebFolder] = useState("");
  const [method, setMethod] = useState<"agent" | "privateKey" | "password" | "keyboardInteractive" | "keyboardInteractivePrompt">(() => (["agent", "privateKey"] as const).find((value) => value === readUiPref("sshAuthMethod")) ?? "keyboardInteractivePrompt");
  const [keyPath, setKeyPath] = useState("");
  const [passphraseCredentialId, setPassphraseCredentialId] = useState("");
  const [credentialId, setCredentialId] = useState("");
  const pickPassword = (item: ManagedItem) => {
    setCredentialId(item.credentialId);
    if (item.username) setUsername((typed) => typed || item.username!);
  };
  const [domain, setDomain] = useState("");
  const [gatewayEndpoint, setGatewayEndpoint] = useState("");
  const [gatewayUsername, setGatewayUsername] = useState("");
  const [gatewayCredentialId, setGatewayCredentialId] = useState("");
  const [desktopWidth, setDesktopWidth] = useState("1280");
  const [desktopHeight, setDesktopHeight] = useState("720");
  const [desktopColorDepth, setDesktopColorDepth] = useState("32");
  const [vncQuality, setVncQuality] = useState<RemoteDesktopConnectRequest["vncQuality"]>("balanced");
  const [allowInsecureVnc, setAllowInsecureVnc] = useState(false);
  const [desktopClipboardEnabled, setDesktopClipboardEnabled] = useState(false);
  const [desktopReconnectEnabled, setDesktopReconnectEnabled] = useState(true);
  const [desktopReconnectAttempts, setDesktopReconnectAttempts] = useState("3");
  const [knownHostsPath, setKnownHostsPath] = useState("");
  const [pinnedFingerprint, setPinnedFingerprint] = useState("");
  const [x11Enabled, setX11Enabled] = useState(false);
  const [x11Display, setX11Display] = useState("");
  const [x11SingleConnection, setX11SingleConnection] = useState(false);
  const [serverAliveInterval, setServerAliveInterval] = useState("");
  const [environmentText, setEnvironmentText] = useState("");
  const [proxy, setProxy] = useState(() => proxyDraft(null));
  const [sshOptions, setSshOptions] = useState<SshOptions>({});
  const [ftp, setFtp] = useState<FtpForm>(NEW_FTP);
  const [jumpHost, setJumpHost] = useState("");
  const [jumpPort, setJumpPort] = useState("22");
  const [jumpUsername, setJumpUsername] = useState("");
  const [terminal, setTerminal] = useState("xterm-256color");
  const [encoding, setEncoding] = useState<"utf-8" | "windows-1252">("utf-8");
  const [serialDevice, setSerialDevice] = useState("");
  const [serialDevices, setSerialDevices] = useState<SerialDeviceInfo[]>([]);
  const [serialDevicesLoading, setSerialDevicesLoading] = useState(false);
  const [serialDevicesError, setSerialDevicesError] = useState<string | null>(null);
  const [baudRate, setBaudRate] = useState("115200");
  const [dataBits, setDataBits] = useState<SerialConnectRequest["dataBits"]>("eight");
  const [stopBits, setStopBits] = useState<SerialConnectRequest["stopBits"]>("one");
  const [parity, setParity] = useState<SerialConnectRequest["parity"]>("none");
  const [flowControl, setFlowControl] = useState<SerialConnectRequest["flowControl"]>("none");
  const [lineEnding, setLineEnding] = useState<SerialConnectRequest["lineEnding"]>("cr-lf");

  const applyUri = () => {
    try {
      const parsed = parseQuickConnectUri(uri);
      setProtocol(parsed.protocol);
      setHost(parsed.host);
      setPort(String(parsed.port));
      setUsername(parsed.username);
      setMethod("agent");
      setCredentialId("");
      setKeyPath("");
      setPassphraseCredentialId("");
      setDomain("");
      setGatewayEndpoint("");
      setGatewayUsername("");
      setGatewayCredentialId("");
      setDesktopClipboardEnabled(false);
      setDesktopReconnectEnabled(true);
      setDesktopReconnectAttempts("3");
      setUriError(null);
      setValidationError(null);
      requestAnimationFrame(() => hostInput.current?.focus());
    } catch (parseError) {
      setUri("");
      setUriError(parseError instanceof Error ? parseError.message : "The URI could not be applied.");
    }
  };

  const refreshSerialDevices = async () => {
    if (!IS_TAURI) {
      setSerialDevicesError("Device refresh requires the desktop runtime.");
      return;
    }
    setSerialDevicesLoading(true);
    setSerialDevicesError(null);
    try {
      setSerialDevices(await invoke<SerialDeviceInfo[]>("serial_list_devices"));
    } catch (refreshError) {
      setSerialDevicesError(String(refreshError));
    } finally {
      setSerialDevicesLoading(false);
    }
  };

  const chooseType = (type: NewSessionType) => {
    if (type === "kubernetes" || type === "wsl") { onSwitchType(type); return; }
    setProtocol(type);
    setAllowInsecureVnc(false);
    setPort(DEFAULT_PORTS[type] ?? "0");
    setValidationError(null);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (protocol === "web") {
      const url = normalizeWebUrl(webUrl);
      if (!url) { setValidationError("Enter a valid http:// or https:// address."); return; }
      const label = webName.trim() || new URL(url).hostname;
      const cleanFolder = webFolder.trim().replace(/^\/+|\/+$/g, "");
      if (webSave) addWebBookmark({ id: crypto.randomUUID(), name: label, url, ...(cleanFolder ? { folder: cleanFolder } : {}) });
      onOpenWeb?.(url, label);
      return;
    }
    const targetError = experimentalDesktopTargetError(protocol, host, allowInsecureVnc);
    if (targetError) {
      setValidationError(targetError);
      return;
    }
    setValidationError(null);
    if (protocol === "ftp") {
      onConnectFtp({
        host: host.trim(),
        port: Number(port),
        username: ftp.username.trim() || "anonymous",
        credentialId: ftp.credentialId.trim() || undefined,
        security: ftp.security,
        trustedCertificate: ftp.security === "none" ? undefined : ftp.trusted_certificate,
      });
      return;
    }
    if (protocol === "telnet") {
      onConnectTelnet({
        host: host.trim(),
        port: Number(port),
        terminal: terminal.trim(),
        encoding,
        columns: 120,
        rows: 32,
      });
      return;
    }
    if (protocol === "serial") {
      onConnectSerial({
        device: serialDevice.trim(),
        baudRate: Number(baudRate),
        dataBits,
        stopBits,
        parity,
        flowControl,
        lineEnding,
      });
      return;
    }
    if (protocol === "rdp" || protocol === "vnc") {
      const parsedReconnectAttempts = Number(desktopReconnectAttempts);
      if (!Number.isInteger(parsedReconnectAttempts) || parsedReconnectAttempts < 0 || parsedReconnectAttempts > 10) {
        setValidationError("Reconnect attempts must be between 0 and 10.");
        return;
      }
      onConnectRemoteDesktop({
        protocol,
        host: host.trim(),
        port: Number(port),
        username: username.trim() || (protocol === "vnc" ? "viewer" : ""),
        domain: domain.trim() || undefined,
        gatewayEndpoint: protocol === "rdp" ? gatewayEndpoint.trim() || undefined : undefined,
        gatewayUsername: protocol === "rdp" ? gatewayUsername.trim() || undefined : undefined,
        gatewayCredentialId: protocol === "rdp" ? gatewayCredentialId.trim() || undefined : undefined,
        credentialId: credentialId.trim() || undefined,
        width: Number(desktopWidth),
        height: Number(desktopHeight),
        colorDepth: Number(desktopColorDepth),
        audioEnabled: false,
        clipboardEnabled: desktopClipboardEnabled && protocol === "vnc",
        vncQuality,
        allowInsecureVnc: protocol === "vnc" && allowInsecureVnc,
        reconnectEnabled: desktopReconnectEnabled,
        reconnectAttempts: parsedReconnectAttempts,
      });
      return;
    }
    const auth = method === "keyboardInteractivePrompt"
      ? { method: "keyboardInteractivePrompt" as const }
      : method === "agent"
      ? { method: "agent" as const }
      : method === "privateKey"
        ? { method: "privateKey" as const, path: keyPath, passphraseCredentialId: passphraseCredentialId.trim() || undefined }
        : method === "keyboardInteractive"
          ? { method: "keyboardInteractive" as const, credentialId }
        : { method: "password" as const, credentialId };
    writeUiPref("sshAuthMethod", method);
    const parsedJumpPort = Number(jumpPort);
    const parsedServerAliveInterval = serverAliveInterval.trim() ? Number(serverAliveInterval) : undefined;
    if (parsedServerAliveInterval !== undefined && (!Number.isInteger(parsedServerAliveInterval) || parsedServerAliveInterval < 0 || parsedServerAliveInterval > MAX_SERVER_ALIVE_INTERVAL_SECONDS)) {
      setUriError(`The keepalive interval must be a whole number between 0 and ${MAX_SERVER_ALIVE_INTERVAL_SECONDS} seconds.`);
      return;
    }
    let environment: Array<[string, string]>;
    try {
      environment = parseSessionEnvironment(environmentText);
    } catch (parseError) {
      setValidationError(parseError instanceof Error ? parseError.message : "The session environment is invalid.");
      return;
    }
    const jumpHosts = jumpHost.trim() && Number.isInteger(parsedJumpPort) && parsedJumpPort > 0 && parsedJumpPort <= 65535
      ? [{ host: jumpHost.trim(), port: parsedJumpPort, username: jumpUsername.trim() || username.trim(), auth: { method: "agent" as const } }]
      : undefined;
    let ssh: SshOptions;
    try {
      ssh = { ...sshOptions, proxy: proxyFromDraft(proxy) };
    } catch (proxyError) {
      setValidationError(proxyError instanceof Error ? proxyError.message : String(proxyError));
      return;
    }
    onConnectSsh({
      ssh,
      host: host.trim(),
      port: Number(port),
      username: username.trim(),
      auth,
      knownHostsPath: knownHostsPath.trim() || undefined,
      pinnedFingerprint: pinnedFingerprint.trim() || undefined,
      x11: x11Enabled ? { display: x11Display.trim(), singleConnection: x11SingleConnection } : undefined,
      serverAliveInterval: parsedServerAliveInterval,
      environment,
      jumpHosts,
      cols: 120,
      rows: 32,
    });
  };

  return (
    <Modal label="New session" onClose={onClose}>
      <form className="quick-connect quick-connect-form" onSubmit={submit}>
        <div className="quick-connect-heading">
          <h2>New session</h2>
          <button type="button" className="icon-button" aria-label="Close new session" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <SessionTypeBar value={protocol} desktop={allowBrowser} onChange={chooseType} />
        <div className="quick-connect-form-body">
          {protocol !== "web" && protocol !== "ftp" && <div className="quick-connect-uri">
            <label htmlFor="quick-connect-uri-input">SSH shorthand or connection URI <span className="optional">optional</span></label>
            <div className="quick-connect-uri-row">
              <input id="quick-connect-uri-input" data-initial-focus autoComplete="off" value={uri}
                onChange={(event) => { setUri(event.target.value); setUriError(null); }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    applyUri();
                  }
                }} placeholder="ops@example.com:22" />
              <button type="button" className="outline-button" onClick={applyUri} disabled={!uri.trim()}>Apply</button>
            </div>
            <small>Press Enter to fill in the connection. Supported links use ssh://, telnet://, rdp:// or vnc://.</small>
            {uriError && <small className="connect-error-inline" role="alert">{uriError}</small>}
          </div>}

          <div className="quick-connect-grid">
            {protocol === "web" ? (
              <>
                <label className="quick-connect-wide">
                  Web address
                  <input autoFocus required value={webUrl} onChange={(event) => { setWebUrl(event.target.value); setValidationError(null); }} placeholder="https://grafana.example.com" />
                </label>
                <label className="quick-connect-wide">
                  Name <span className="optional">optional</span>
                  <input value={webName} onChange={(event) => setWebName(event.target.value)} placeholder="Grafana" />
                </label>
                <label className="quick-connect-wide">
                  Folder <span className="optional">optional</span>
                  <input value={webFolder} onChange={(event) => setWebFolder(event.target.value)} placeholder="Unfiled" disabled={!webSave} />
                </label>
                <label className="quick-connect-wide quick-connect-check">
                  <input type="checkbox" checked={webSave} onChange={(event) => setWebSave(event.target.checked)} /> Save as a session in the list
                </label>
              </>
            ) : protocol === "serial" ? (
              <>
                <label className="quick-connect-wide">
                  Device path
                  <div className="serial-device-input"><input autoFocus required list="serial-device-options" value={serialDevice} onChange={(event) => setSerialDevice(event.target.value)} placeholder="/dev/tty.usbserial-… or COM3" /><button type="button" className="outline-button" onClick={() => void refreshSerialDevices()} disabled={serialDevicesLoading}>{serialDevicesLoading ? "Refreshing" : "Refresh"}</button></div>
                  <datalist id="serial-device-options">{serialDevices.map((item) => <option key={item.device} value={item.device}>{item.kind}</option>)}</datalist>
                  <small>Refresh is explicit and reads port metadata only; manual entry remains available.</small>
                  {serialDevicesError && <small className="connect-error-inline" role="alert">{serialDevicesError}</small>}
                </label>
                <label>
                  Baud rate
                  <input required inputMode="numeric" pattern="[0-9]+" value={baudRate} onChange={(event) => setBaudRate(event.target.value)} />
                </label>
                <label>
                  Data bits
                  <select value={dataBits} onChange={(event) => setDataBits(event.target.value as SerialConnectRequest["dataBits"])}>
                    <option value="five">5</option>
                    <option value="six">6</option>
                    <option value="seven">7</option>
                    <option value="eight">8</option>
                  </select>
                </label>
                <label>
                  Stop bits
                  <select value={stopBits} onChange={(event) => setStopBits(event.target.value as SerialConnectRequest["stopBits"])}>
                    <option value="one">1</option>
                    <option value="two">2</option>
                  </select>
                </label>
                <label>
                  Parity
                  <select value={parity} onChange={(event) => setParity(event.target.value as SerialConnectRequest["parity"])}>
                    <option value="none">None</option>
                    <option value="odd">Odd</option>
                    <option value="even">Even</option>
                  </select>
                </label>
                <label>
                  Flow control
                  <select value={flowControl} onChange={(event) => setFlowControl(event.target.value as SerialConnectRequest["flowControl"])}>
                    <option value="none">None</option>
                    <option value="software">Software</option>
                    <option value="hardware">Hardware</option>
                  </select>
                </label>
                <label className="quick-connect-wide">
                  Line ending
                  <select value={lineEnding} onChange={(event) => setLineEnding(event.target.value as SerialConnectRequest["lineEnding"])}>
                    <option value="cr-lf">CRLF</option>
                    <option value="cr">CR</option>
                    <option value="lf">LF</option>
                    <option value="none">None</option>
                  </select>
                </label>
              </>
            ) : (
              <>
                <label>
                  Host
                  <input ref={hostInput} required value={host} onChange={(event) => setHost(event.target.value)} placeholder="bastion.example.com" />
                  {protocol === "rdp" ? <small>RDP accepts a hostname or IP through native certificate validation; untrusted certificates fail closed. Real-server interoperability remains experimental.</small> : protocol === "vnc" ? <small>{allowInsecureVnc ? "Unencrypted TCP is explicitly enabled for this target; prefer an SSH tunnel or TLS-capable VNC server." : "Safe default: use 127.0.0.1 or ::1, including a local SSH-tunnel endpoint. Remote targets stay blocked until you opt in."}</small> : null}
                </label>
                <label>
                  Port
                  <input required inputMode="numeric" pattern="[0-9]+" value={port} onChange={(event) => setPort(event.target.value)} />
                </label>

                {protocol === "ftp" ? <FtpFields form={ftp} onChange={setFtp} onPort={(value) => setPort(String(value))} /> : protocol === "ssh" ? (
                  <>
                    <label className="quick-connect-wide">
                      Username
                      <input required value={username} onChange={(event) => setUsername(event.target.value)} placeholder="ops" />
                    </label>
                    <label className="quick-connect-wide">
                      Authentication
                      <select value={method} onChange={(event) => setMethod(event.target.value as "agent" | "privateKey" | "password" | "keyboardInteractive" | "keyboardInteractivePrompt")}>
                        <option value="keyboardInteractivePrompt">Password or one-time code</option>
                        <option value="privateKey">Private key file</option>
                        <option value="agent">SSH agent</option>
                        <option value="password">Password saved in the vault</option>
                        <option value="keyboardInteractive">One-time response saved in the vault</option>
                      </select>
                    </label>
                    {method === "privateKey" ? (
                      <>
                        <label className="quick-connect-wide">
                          Private key path
                          <input required value={keyPath} onChange={(event) => setKeyPath(event.target.value)} placeholder="~/.ssh/server_key" />
                          <small>OpenSSH, PEM and PuTTY .ppk keys. The file stays where it is.</small>
                        </label>
                        <label className="quick-connect-wide">
                          Vault name of the passphrase <span className="optional">optional</span>
                          <input value={passphraseCredentialId} onChange={(event) => setPassphraseCredentialId(event.target.value)} placeholder="Leave empty to be asked" />
                          <small>If the key has a passphrase, MobaRust asks for it when you connect.</small>
                        </label>
                        <div className="quick-connect-wide"><PasswordPicker onPick={(item) => setPassphraseCredentialId(item.credentialId)} /></div>
                      </>
                    ) : method === "password" || method === "keyboardInteractive" ? (<>
                      <label className="quick-connect-wide">
                        {method === "keyboardInteractive" ? "Keyboard-interactive response reference" : "Credential reference"}
                        <input required value={credentialId} onChange={(event) => setCredentialId(event.target.value)} placeholder="prod-bastion-password" />
                        <small>{method === "keyboardInteractive" ? "The native layer answers non-echo prompts with this vault secret; echo prompts are refused." : "Only an opaque vault reference crosses IPC, never the password."}</small>
                      </label>
                      <div className="quick-connect-wide"><PasswordPicker onPick={pickPassword} /></div>
                    </>
                    ) : (
                      <div className="quick-connect-wide quick-connect-hint">
                        <ShieldCheck size={14} />
                        <span>{method === "keyboardInteractivePrompt" ? "You type it when the server asks. MobaRust does not save it." : "Uses the keys already loaded in your SSH agent."}</span>
                      </div>
                    )}
                    <details className="quick-connect-wide quick-connect-advanced"><summary>Advanced options</summary><div className="quick-connect-grid">
                    <label className="quick-connect-wide">
                      Jump host <span className="optional">optional · SSH agent</span>
                      <input value={jumpHost} onChange={(event) => setJumpHost(event.target.value)} placeholder="bastion.internal.example" />
                    </label>
                    {jumpHost.trim() && (
                      <>
                        <label>
                          Jump port
                          <input required inputMode="numeric" pattern="[0-9]+" value={jumpPort} onChange={(event) => setJumpPort(event.target.value)} />
                        </label>
                        <label>
                          Jump username
                          <input required value={jumpUsername} onChange={(event) => setJumpUsername(event.target.value)} placeholder={username || "ops"} />
                        </label>
                      </>
                    )}
                    <label className="quick-connect-wide">
                      Known hosts file <span className="optional">optional</span>
                      <input value={knownHostsPath} onChange={(event) => setKnownHostsPath(event.target.value)} placeholder="/path/to/known_hosts" />
                      <small>Leave empty to review the server's key yourself the first time.</small>
                    </label>
                    <label className="quick-connect-wide">
                      Pinned SHA-256 fingerprint <span className="optional">optional</span>
                      <input value={pinnedFingerprint} onChange={(event) => setPinnedFingerprint(event.target.value)} placeholder="SHA256:... (for deliberate first trust)" />
                    </label>
                    <label className="quick-connect-wide">
                      Keepalive interval <span className="optional">optional · seconds</span>
                      <input type="number" min="0" max={MAX_SERVER_ALIVE_INTERVAL_SECONDS} step="1" value={serverAliveInterval} placeholder="15" onChange={(event) => setServerAliveInterval(event.target.value)} />
                      <small>Leave blank for the 15-second default. Enter 0 to disable keepalives.</small>
                    </label>
                    <label className="quick-connect-wide">
                      Remote environment <span className="optional">optional · NAME=value per line</span>
                      <textarea value={environmentText} onChange={(event) => setEnvironmentText(event.target.value)} placeholder={'TERM=xterm-256color\nLANG=C.UTF-8'} rows={4} />
                      <small>Applied only to this SSH shell. These values are session configuration, not vault secrets; do not put passwords or tokens here.</small>
                    </label>
                    <label className="quick-connect-wide quick-connect-check-row">
                      <input type="checkbox" checked={x11Enabled} onChange={(event) => setX11Enabled(event.target.checked)} />
                      <span>Enable SSH X11 forwarding</span>
                    </label>
                    {x11Enabled && (
                      <>
                        <label className="quick-connect-wide">
                          Local X11 display target
                          <input required value={x11Display} onChange={(event) => setX11Display(event.target.value)} placeholder={navigator.platform.includes("Win") ? "tcp://127.0.0.1:6000" : "tcp://127.0.0.1:6000 or unix:///tmp/.X11-unix/X0"} />
                          <small>Start a local X server{navigator.platform.includes("Mac") ? " such as XQuartz" : ""}. Enter the loopback address it listens on{navigator.platform.includes("Win") ? "." : " or its absolute Unix socket path."}</small>
                        </label>
                        <label className="quick-connect-wide quick-connect-check-row">
                          <input type="checkbox" checked={x11SingleConnection} onChange={(event) => setX11SingleConnection(event.target.checked)} />
                          <span>Allow one X11 connection only</span>
                        </label>
                      </>
                    )}
                    <ProxyFields draft={proxy} onChange={setProxy} />
                    <SshSwitches options={sshOptions} onChange={setSshOptions} />
                    </div></details>
                  </>
                ) : protocol === "rdp" || protocol === "vnc" ? (
                  <>
                    <label className="quick-connect-wide">
                      Username <span className="optional">{protocol === "vnc" ? "optional for no-auth servers" : "required"}</span>
                      <input required={protocol === "rdp"} value={username} onChange={(event) => setUsername(event.target.value)} placeholder={protocol === "rdp" ? "Administrator" : "viewer"} />
                    </label>
                    {protocol === "rdp" && <label>
                      Domain <span className="optional">optional</span>
                      <input value={domain} onChange={(event) => setDomain(event.target.value)} placeholder="WORKGROUP" />
                    </label>}
                    {protocol === "rdp" && <>
                      <label>
                        Gateway endpoint <span className="optional">optional · host:port</span>
                        <input value={gatewayEndpoint} onChange={(event) => setGatewayEndpoint(event.target.value)} placeholder="rdg.example.com:443" />
                        <small>Explicit RDS gateway only; system gateway settings are never discovered.</small>
                      </label>
                      <label>
                        Gateway username <span className="optional">required with gateway</span>
                        <input value={gatewayUsername} onChange={(event) => setGatewayUsername(event.target.value)} placeholder="gateway-user" />
                      </label>
                      <label className="quick-connect-wide">
                        Gateway credential reference <span className="optional">required with gateway</span>
                        <input value={gatewayCredentialId} onChange={(event) => setGatewayCredentialId(event.target.value)} placeholder="rdg-password" autoComplete="off" />
                        <small>Separate opaque vault reference; the secret is sent only through the native helper pipe.</small>
                      </label>
                    </>}
                    <label className="quick-connect-wide">
                      Credential reference <span className="optional">{protocol === "vnc" ? "optional for no-auth" : "required"}</span>
                      <input required={protocol === "rdp"} value={credentialId} onChange={(event) => setCredentialId(event.target.value)} placeholder={protocol === "rdp" ? "windows-admin-password" : "vnc-password"} />
                      <small>Only an opaque vault reference crosses IPC. The secret is handed to the isolated native helper.</small>
                    </label>
                    <div className="quick-connect-wide"><PasswordPicker onPick={pickPassword} /></div>
                    <label>
                      Width
                      <input required inputMode="numeric" pattern="[0-9]+" value={desktopWidth} onChange={(event) => setDesktopWidth(event.target.value)} />
                    </label>
                    <label>
                      Height
                      <input required inputMode="numeric" pattern="[0-9]+" value={desktopHeight} onChange={(event) => setDesktopHeight(event.target.value)} />
                    </label>
                    {protocol === "rdp" ? <label>
                      Color depth
                      <select value={desktopColorDepth} onChange={(event) => setDesktopColorDepth(event.target.value)}><option value="16">16-bit</option><option value="32">32-bit</option></select>
                      <small>The current native RDP candidate supports 16-bit and 32-bit color depth.</small>
                    </label> : <label>
                      Quality
                      <select value={vncQuality} onChange={(event) => setVncQuality(event.target.value as RemoteDesktopConnectRequest["vncQuality"])}><option value="balanced">Balanced</option><option value="low-latency">Low latency</option><option value="low-bandwidth">Low bandwidth</option></select>
                      <small>Controls the VNC encoding preference and bounded refresh cadence.</small>
                    </label>}
                    {protocol === "vnc" && <label className="quick-connect-wide quick-connect-check-row">
                      <input type="checkbox" checked={allowInsecureVnc} onChange={(event) => setAllowInsecureVnc(event.target.checked)} />
                      <span>Allow unencrypted VNC over TCP <small>explicit opt-in · use an SSH tunnel or TLS-capable VNC server when possible</small></span>
                    </label>}
                    {protocol === "vnc" && <label className="quick-connect-wide quick-connect-check-row">
                      <input type="checkbox" checked={desktopClipboardEnabled} onChange={(event) => setDesktopClipboardEnabled(event.target.checked)} />
                      <span>Enable clipboard redirection <small>opt-in · local Latin-1 helper path</small></span>
                    </label>}
                    <label className="quick-connect-wide quick-connect-check-row">
                      <input type="checkbox" checked={desktopReconnectEnabled} onChange={(event) => setDesktopReconnectEnabled(event.target.checked)} />
                      <span>Reconnect after connection loss <small>bounded and cancellable</small></span>
                    </label>
                    <label>
                      Reconnect attempts
                      <input type="number" min="0" max="10" step="1" value={desktopReconnectAttempts} onChange={(event) => setDesktopReconnectAttempts(event.target.value)} />
                      <small>0–10 retries after an active connection is lost.</small>
                    </label>
                    {protocol === "rdp" && <div className="quick-connect-wide quick-connect-hint"><ShieldCheck size={14} /><span>Audio redirection is not enabled in the current helper yet; the connection will use video and input only.</span></div>}
                    <div className="quick-connect-wide quick-connect-hint"><ShieldCheck size={14} /><span>{protocol === "rdp" ? "RDP accepts a hostname or IP and uses native platform certificate validation; untrusted certificates fail closed. Real-server and Windows interoperability remain experimental." : allowInsecureVnc ? "VNC plaintext TCP is enabled only by this explicit opt-in. Prefer an SSH tunnel or TLS-capable VNC server; MobaRust does not add encryption." : "VNC defaults to IP-literal loopback targets and legacy transport; use a protected tunnel for a remote server, or explicitly opt in to unencrypted TCP."}</span></div>
                  </>
                ) : (
                  <>
                    <label className="quick-connect-wide">
                      Terminal type
                      <input required value={terminal} onChange={(event) => setTerminal(event.target.value)} placeholder="xterm-256color" />
                    </label>
                    <label className="quick-connect-wide">
                      Encoding
                      <select value={encoding} onChange={(event) => setEncoding(event.target.value as "utf-8" | "windows-1252")}>
                        <option value="utf-8">UTF-8</option>
                        <option value="windows-1252">Windows-1252</option>
                      </select>
                    </label>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {(validationError || error) && (
          <div className="connect-error" role="alert">
            <strong>{validationError ? "Connection blocked" : "Connection failed"}</strong>
            <span>{validationError || error}</span>
          </div>
        )}

        <div className="quick-connect-footer">
          <span>
            <ShieldCheck size={14} />
            {protocol === "web"
              ? "Opens as a tab. The page cannot reach MobaRust or its saved credentials."
              : protocol === "ssh"
              ? "New servers ask for your approval first."
              : protocol === "ftp"
              ? ftp.security === "none" ? "Your password and your files travel unencrypted." : "The connection is encrypted. A new certificate asks for your approval first."
              : protocol === "telnet"
                ? "Telnet traffic is plaintext and unauthenticated."
                : protocol === "rdp"
                  ? "RDP uses the isolated helper; credentials stay in the native vault boundary."
                  : protocol === "vnc"
                    ? "VNC capability is isolated; legacy VNC password transport is not SSH-level encryption."
                : "Serial device traffic is not encrypted by MobaRust."}
          </span>
          <div>
            <button type="button" className="outline-button" onClick={onClose}>Cancel</button>
            <button className="primary-button" type="submit">
              <Network size={14} />
              {protocol === "web" ? "Open browser" : <>Connect {protocol === "ssh" ? "SSH" : protocol === "telnet" ? "Telnet" : protocol === "ftp" ? "FTP" : protocol === "rdp" ? "RDP" : protocol === "vnc" ? "VNC" : "Serial"}</>}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

export default App;
