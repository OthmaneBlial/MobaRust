import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ClipboardEvent as ReactClipboardEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type UIEvent as ReactUIEvent, type WheelEvent as ReactWheelEvent } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { Channel, invoke } from "@tauri-apps/api/core";
import { RemoteFramebufferQueue } from "./remote-desktop-framebuffer";
import { listen, type Event as TauriEvent, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview, type DragDropEvent } from "@tauri-apps/api/webview";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal, type ITheme } from "@xterm/xterm";
import {
  experimentalDesktopTargetError,
} from "./connection-safety";
import { parseQuickConnectUri, type QuickConnectUri } from "./connection-uri";
import { applyRemoteEditorInput, countTextMatches, highlightRemoteCode, remoteEditorLanguage, remoteEditorSaveNotice, reloadRemoteEditorDocument, replaceTextMatches } from "./remote-editor";
import {
  parseRemoteDesktopProfile,
  remoteDesktopCanResize,
  remoteDesktopCanReceiveClipboard,
  remoteDesktopCanSendClipboard,
  remoteDesktopTransportLabel,
  supportsNativeRdpClipboard,
} from "./remote-desktop-profile";
import { formatSessionEnvironment, parseSessionEnvironment } from "./session-environment";
import { createTerminalHttpLinkProvider } from "./terminal-links";
import { shouldConfirmTerminalPaste } from "./terminal-paste";
import { approveTerminalPaste, listenTerminalInput, prepareTerminalPaste, settleTerminalWrites, TerminalInputQueue } from "./terminal-input";
import { sanitizeTerminalTitle } from "./terminal-title";
import { terminalBufferText } from "./terminal-output";
import { createWheelZoom, terminalFontSizeAfterZoom } from "./terminal-zoom";
import { focusConnectedTerminal } from "./terminal-focus";
import { formatShortcut, matchesShortcut, shortcutFromText, shortcutToText, usesMacShortcuts, fixedShortcuts, matchesTerminalShortcut } from "./keyboard-shortcuts";
import { createSshAuthHandler, type SshAuthEvent } from "./ssh-authentication";
import { parseTunnelPort } from "./tunnel-port";
import { retainOperationHistory } from "./operation-history";
import { findLayoutPath, layoutTerminalIds, neighborPane, paneBounds, removeLayoutNode, replaceLayoutNode, resizePane, swapWithNextPane, updateLayoutRatio, type ArrowDirection, type SplitPath, type TerminalLayoutNode } from "./terminal-layout";
import { chooseOverwrite, confirmAction, confirmSessionStartup, promptText } from "./text-prompt";
import { remoteSessionCloseError, remoteSessionCloseStatus, remoteSessionStateError, sanitizeTerminalErrorDetail } from "./terminal-session-close";
import { cachedTheme, terminalAppearanceFromPrefs, terminalFonts, terminalPaletteLabels, terminalThemes, type ColorTheme, type TerminalAppearance } from "./theme";
import { boundedRemoteDesktopSize, enqueueRemoteDesktopPointer, mapRemoteDesktopPoint, remoteDesktopKeyCode, remoteDesktopKeyState, remoteDesktopPointerPoint, remoteDesktopSizeChanged, type RemoteDesktopPointerQueueItem, type RemoteDesktopPoint, type RemoteDesktopSize } from "./remote-desktop-input";
import { startSessionDrag, type SessionDrop } from "./session-drag";
import { TipsDialog } from "./TipsDialog";
import { BitwardenPanel, BitwardenPicker } from "./Bitwarden";
import { showSavedPassword } from "./credentials";
import { RemoteMonitorView, type MonitoredTerminal } from "./RemoteMonitor";
import type { MonitoringServer } from "./MonitoringServers";
import { formatBytes } from "./format";
import { readClipboardText, terminalRightClick } from "./clipboard";
import { DetachedWindows, type DetachedMessage, type DetachedOptions } from "./detached-windows";
import { remoteChildPath, remoteParentPath } from "./remote-path";
import { quoteRemotePromptPath } from "./remote-prompt";
import { dropHitsPanel, MAX_DROPPED_UPLOADS, normalizeDroppedUploadPaths } from "./transfer-input";
import desktopPackage from "../package.json";
import { broadcastTargetLabels, clampSidebarWidth, clampSftpDockWidth, folderTree, inFolder, movedFolder, normalizeFolder, orderSessions, placeSession, pushClosed, readUiPref, resolveGroupName, runBounded, sshSessionIdsByFolder, writeUiPref, groupHue, parsePinnedGroups, parseRestoredTabs, SFTP_DOCK_DEFAULT, SFTP_DOCK_MAX, SFTP_DOCK_MIN, parseSessionAccents, sessionAccentOptions, type SessionAccent, preapproveStartup, startupPreapproved } from "./workspace-layout";
import { MobaXtermImportDialog } from "./MobaXtermImportDialog";
import { Modal } from "./Modal";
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
import { resolveSavedJumpAlias } from "./saved-jump-alias";
import { hostKeyHistory, hostKeyOwner, hostKeyQuestion, pinObservedHostKey, type ObservedHostKey } from "./host-key-trust";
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
  Star,
  Square,
  Sun,
  Terminal as TerminalIcon,
  Trash2,
  Upload,
  X,
  type LucideIcon,
  Eye,
} from "lucide-react";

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
  monitoringServers?: MonitoringServer[];
};
const NO_MONITORING_SERVERS: MonitoringServer[] = [];

type PortableVaultStatus = {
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
type TerminalPreferences = TerminalAppearance & { rightClickPaste: boolean };

type TerminalViewportProps = {
  label: string;
  theme: ITheme;
  workspaceId: string;
  instanceKey: number;
  remoteSessionId: string | null;
  remoteProtocol: "ssh" | "telnet" | "serial" | DesktopProtocol | null;
  localTarget: LocalTerminalTarget;
  remoteDesktopRequest?: RemoteDesktopConnectRequest | null;
  fontSize: number;
  fontFamily: string;
  scrollbackLines: number;
  cursorBlink: boolean;
  copyOnSelect: boolean;
  confirmMultilinePaste: boolean;
  rightClickPaste: boolean;
  detachedSize?: DetachedSize;
  onZoom: (action: "increase" | "decrease") => void;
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

/** The size of the separate window a terminal is shown in. */
type DetachedSize = { cols: number; rows: number };

type WorkspaceTerminal = {
  id: string;
  instanceKey: number;
  label: string;
  remoteSessionId: string | null;
  remoteProtocol: "ssh" | "telnet" | "serial" | DesktopProtocol | null;
  localTarget: LocalTerminalTarget;
  remoteDesktopRequest?: RemoteDesktopConnectRequest | null;
  remoteHost: string | null;
  status: TerminalStatus;
  reopen?: ReopenSpec;
  hue?: string;
  savedId?: string;
  profileId?: string;
  detached?: DetachedSize;
  // How to save this connection, while it is not a saved session.
  unsaved?: ConnectionTarget;
  // Set when the user renamed the tab, so shell titles stop overwriting it.
  pinnedLabel?: boolean;
};

type ConnectionTarget =
  | { kind: "ssh"; request: SshConnectRequest }
  | { kind: "telnet"; request: TelnetConnectRequest }
  | { kind: "serial"; request: SerialConnectRequest }
  | { kind: "desktop"; request: RemoteDesktopConnectRequest };
type SaveAs = { name: string; folder?: string };
type QuickConnectPreset = { target?: QuickConnectUri; folder?: string };
const SAVE_COMMANDS = { ssh: "session_save_ssh", telnet: "session_save_telnet", serial: "session_save_serial", desktop: "session_save_remote_desktop" } as const;

type ReopenSpec = { kind: "ssh"; request: SshConnectRequest; label: string; origin?: TerminalOrigin } | { kind: "local"; target: LocalTerminalTarget; label: string; savedId?: string };
type TerminalOrigin = { hue?: string; savedId?: string };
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
  | { type: "wsl"; distribution: string; cwd?: string; environment?: Array<[string, string]>; startupCommand?: string };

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

type SavedSession = {
  id: string;
  name: string;
  protocol: string;
  hostname: string;
  port: number;
  username?: string | null;
  last_used_at?: number | null;
  known_hosts_path?: string | null;
  pinned_fingerprint?: string | null;
  x11_display?: string | null;
  x11_single_connection?: boolean;
  server_alive_interval?: number | null;
  folder: string | null;
  jump_hosts: string[];
  tags: string[];
  favorite: boolean;
  startup_directory: string | null;
  startup_command: string | null;
  environment: Array<[string, string]>;
  notes: string | null;
  serial_profile?: {
    device: string;
    baud_rate: number;
    data_bits: "five" | "six" | "seven" | "eight";
    stop_bits: "one" | "two";
    parity: "none" | "odd" | "even";
    flow_control: "none" | "software" | "hardware";
    line_ending: "none" | "cr-lf" | "cr" | "lf";
  } | null;
  telnet_profile?: {
    terminal: string;
    encoding: "utf-8" | "windows-1252";
    columns: number;
    rows: number;
  } | null;
  jump_host_profiles?: SavedJumpHost[];
  remote_desktop_profile?: {
    domain?: string | null;
    gateway?: {
      endpoint: string;
      username: string;
      credential_ref: string;
    } | null;
    width: number;
    height: number;
    color_depth: number;
    audio_enabled: boolean;
    clipboard_enabled?: boolean;
    vnc_quality?: "balanced" | "low-latency" | "low-bandwidth";
    allow_insecure_vnc?: boolean;
    reconnect_enabled?: boolean;
    reconnect_attempts?: number;
  } | null;
  auth: SavedAuth;
};

type SavedAuth =
  | { kind: "none" }
  | { kind: "agent" }
  | { kind: "agentSocket"; path: string; requireBinding: boolean }
  | { kind: "password"; credentialRef: string }
  | { kind: "privateKey"; keyRef: string; credentialRef?: string | null }
  | { kind: "keyboardInteractive"; credentialRef: string }
  | { kind: "keyboardInteractivePrompt" };

type SessionBatchEdit = {
  ids: string[];
  folder?: string;
  username?: string;
  key?: Extract<SavedAuth, { kind: "privateKey" }>;
};

type SavedJumpHost = {
  host: string;
  port: number;
  username: string;
  known_hosts_path?: string | null;
  pinned_fingerprint?: string | null;
  server_alive_interval?: number | null;
  auth: SavedAuth;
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

type SshAuthRequest =
  | { method: "agent" }
  | { method: "agentSocket"; path: string; requireBinding: boolean }
  | { method: "keyboardInteractivePrompt" }
  | { method: "privateKey"; path: string; passphraseCredentialId?: string }
  | { method: "password"; credentialId: string }
  | { method: "keyboardInteractive"; credentialId: string };

type SshConnectRequest = {
  host: string;
  port: number;
  username: string;
  auth: SshAuthRequest;
  knownHostsPath?: string;
  pinnedFingerprint?: string;
  jumpHosts?: SshJumpHostRequest[];
  x11?: {
    display: string;
    singleConnection: boolean;
  };
  serverAliveInterval?: number;
  environment?: Array<[string, string]>;
  startupDirectory?: string;
  startupCommand?: string;
  reconnectAttempts?: number;
  connectTimeoutMs?: number;
  cols: number;
  rows: number;
};

type SshJumpHostRequest = {
  host: string;
  port: number;
  username: string;
  auth: SshAuthRequest;
  knownHostsPath?: string;
  pinnedFingerprint?: string;
  serverAliveInterval?: number;
};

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

type TransferProtocol = "sftp" | "scp";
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
type AuditProtocol = "SSH" | "SFTP" | "SCP" | "RDP" | "VNC" | "TELNET" | "SERIAL" | "LOCAL";
type AuditEvent = {
  id: string;
  timestamp: number;
  kind: AuditEventKind;
  sessionId?: string | null;
  protocol?: AuditProtocol | null;
};

type TunnelState = "listening" | "running" | "stopping" | "stopped" | "failed";

type SshTunnelEvent = {
  tunnelId: string;
  terminalId: string;
  localHost: string;
  localPort: number;
  targetHost: string;
  targetPort: number;
  kind: "local" | "dynamic" | "remote";
  state: TunnelState;
  connections: number;
  bytesForwarded: number;
  error?: string | null;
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
    { label: "New connection", hint: formatShortcut(keyboard.quickConnect), icon: Network },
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

function auditProtocol(protocol: string | null | undefined): AuditProtocol | null {
  const normalized = protocol?.toUpperCase();
  return normalized === "SSH" || normalized === "SFTP" || normalized === "SCP" || normalized === "RDP" || normalized === "VNC" || normalized === "TELNET" || normalized === "SERIAL" || normalized === "LOCAL"
    ? normalized
    : null;
}

function TerminalViewport({ label, theme, workspaceId, instanceKey, remoteSessionId, remoteProtocol, localTarget, fontSize, fontFamily, scrollbackLines, cursorBlink, copyOnSelect, confirmMultilinePaste, rightClickPaste, detachedSize, onZoom, onStatusChange, onNativeTerminalId, onInput, onTerminalPaste, onTerminalReady, onTerminalDisposed, onSearchResults, onTitleChange, onBell }: TerminalViewportProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalIdRef = useRef<string | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const terminalOptionsRef = useRef({ fontSize, fontFamily, scrollbackLines, cursorBlink, theme });
  const fitTerminalRef = useRef<(() => void) | null>(null);
  const confirmMultilinePasteRef = useRef(confirmMultilinePaste);
  const rightClickPasteRef = useRef(rightClickPaste);
  const copyOnSelectRef = useRef(copyOnSelect);
  const detachedSizeRef = useRef(detachedSize);
  useEffect(() => { copyOnSelectRef.current = copyOnSelect; }, [copyOnSelect]);
  useEffect(() => {
    detachedSizeRef.current = detachedSize;
    fitTerminalRef.current?.();
  }, [detachedSize]);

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
    const selectionCopy = terminal.onSelectionChange(() => {
      const selection = terminal.getSelection();
      if (copyOnSelectRef.current && selection) void navigator.clipboard?.writeText(selection).catch(() => undefined);
    });
    const searchResults = searchAddon.onDidChangeResults((event) => onSearchResults(workspaceId, event.resultIndex, event.resultCount));
    const terminalLinks = terminal.registerLinkProvider(createTerminalHttpLinkProvider(
      (bufferLineNumber) => terminal.buffer.active.getLine(bufferLineNumber),
      async (url) => {
        if (await confirmAction(`Open this external URL?\n\n${url}`) && !disposed) window.open(url, "_blank", "noopener,noreferrer");
      },
    ));
    onTerminalReady(workspaceId, terminal, searchAddon);

    const fit = () => {
      const detached = detachedSizeRef.current;
      if (detached) terminal.resize(detached.cols, detached.rows);
      else if (host.clientWidth > 0 && host.clientHeight > 0) fitAddon.fit();
      const terminalId = terminalIdRef.current;
      if (IS_TAURI && terminalId && remoteProtocol !== "serial") {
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
      if (!IS_TAURI || !rightClickPasteRef.current) return;
      event.preventDefault();
      event.stopPropagation();
      if (terminalRightClick(terminal, copyOnSelectRef.current) === "copied") return;
      void onTerminalPaste(workspaceId, terminalIdRef.current, readClipboardText, confirmMultilinePasteRef.current);
    };
    host.addEventListener("contextmenu", onContextMenu, true);
    const onWheel = createWheelZoom(usesMacShortcuts(), onZoom);
    host.addEventListener("wheel", onWheel, { capture: true, passive: false });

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
          } else if (state === "reconnecting") {
            reportStateError("reconnecting", error);
            if (!error) hasReportedRemoteError = false;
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
          const attachCommand = remoteProtocol === "ssh" ? "ssh_attach" : remoteProtocol === "telnet" ? "telnet_attach" : "serial_attach";
          const closeCommand = remoteProtocol === "ssh" ? "ssh_close" : remoteProtocol === "telnet" ? "telnet_close" : "serial_close";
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
      selectionCopy.dispose();
      searchResults.dispose();
      terminalLinks.dispose();
      host.removeEventListener("paste", onPaste, true);
      host.removeEventListener("contextmenu", onContextMenu, true);
      host.removeEventListener("wheel", onWheel, true);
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
  }, [instanceKey, localTarget, onBell, onTerminalPaste, onInput, onNativeTerminalId, onSearchResults, onStatusChange, onTerminalDisposed, onTerminalReady, onTitleChange, onZoom, remoteProtocol, remoteSessionId, workspaceId]);

  useEffect(() => {
    // Renaming a pane updates its input name without restarting its session.
    terminalRef.current?.textarea?.setAttribute("aria-label", `${label} terminal input`);
  }, [label, instanceKey, localTarget, remoteProtocol, remoteSessionId]);

  return <div className="terminal-host" ref={hostRef} role="group" aria-label={`${label} · ${remoteProtocol ? remoteProtocol.toUpperCase() : "local"} terminal`} />;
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
  const [capabilities, setCapabilities] = useState<RemoteDesktopCapabilities | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState({ width: request.width, height: request.height });
  const [remoteClipboard, setRemoteClipboard] = useState<string | null>(null);
  const [clipboardCopied, setClipboardCopied] = useState(false);
  const [connectAttempt, setConnectAttempt] = useState(0);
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

    const setErrorAndFail = (message: string) => {
      if (disposed) return;
      failed = true;
      frames.reset();
      const sessionId = sessionIdRef.current;
      if (sessionId) void invoke("remote_desktop_stop", { sessionId }).catch(() => undefined);
      setError(message);
      onStatusChange(workspaceId, "error");
    };

    const sendResize = () => {
      if (!remoteDesktopCanResize(request.protocol, capabilitiesRef.current)) return;
      const size = boundedRemoteDesktopSize(host.clientWidth, host.clientHeight);
      if (!size) return;
      setDimensions(size);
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
      }, 75);
    };

    const frames = new RemoteFramebufferQueue(
      async (generation) => {
        const sessionId = sessionIdRef.current;
        if (disposed || !sessionId) return new ArrayBuffer(0);
        return invoke<ArrayBuffer>("remote_desktop_framebuffer", { sessionId, generation });
      },
      ({ width, height, pixels }) => {
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          setDimensions({ width, height });
        }
        const context = canvas.getContext("2d");
        if (!context) throw new Error("The remote desktop renderer is unavailable.");
        context.putImageData(new ImageData(pixels, width, height), 0, 0);
      },
      (error) => setErrorAndFail(String(error)),
    );

    const boot = async () => {
      setError(null);
      setCapabilities(null);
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
            setCapabilities(helperEvent.payload.capabilities);
            if (helperEvent.payload.capabilities.serverResize) sendResize();
          }
          if (helperEvent.event === "state") {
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
              setCapabilities(null);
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
            if (!remoteDesktopCanReceiveClipboard(request.protocol, request.clipboardEnabled, capabilitiesRef.current)) {
              setErrorAndFail("The remote desktop helper sent clipboard data without negotiated opt-in.");
              return;
            }
            setRemoteClipboard(helperEvent.payload.text);
            setClipboardCopied(false);
          }
          if (helperEvent.event === "diagnostic") setError(helperEvent.payload.message);
        });
        const response = await invoke<RemoteDesktopConnectResponse>("remote_desktop_start", { request, onEvent });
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

    const syncFullscreen = () => setIsFullscreen(document.fullscreenElement === host);
    document.addEventListener("fullscreenchange", syncFullscreen);

    const observer = new ResizeObserver(sendResize);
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
      resizeTimer = null;
      pendingResize = null;
      document.removeEventListener("fullscreenchange", syncFullscreen);
      const sessionId = sessionIdRef.current;
      sessionIdRef.current = null;
      onNativeTerminalId(workspaceId, null);
      if (IS_TAURI && sessionId) void invoke("remote_desktop_stop", { sessionId }).catch(() => undefined);
    };
  }, [connectAttempt, instanceKey, onNativeTerminalId, onStatusChange, request, workspaceId]);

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
    const host = hostRef.current;
    if (!host) return;
    setFullscreenError(null);
    try {
      if (document.fullscreenElement === host) await document.exitFullscreen();
      else await host.requestFullscreen();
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
    if (!remoteDesktopCanSendClipboard(request.protocol, request.clipboardEnabled, capabilitiesRef.current)) {
      event.preventDefault();
      setError(!request.clipboardEnabled
        ? `${request.protocol.toUpperCase()} clipboard redirection is disabled for this session.`
        : "The native helper does not advertise clipboard input for this session.");
      return;
    }
    event.preventDefault();
    void invoke("remote_desktop_clipboard", { payload: { sessionId, text } }).catch((sendError) => setError(String(sendError)));
  };

  return <div className="remote-desktop-viewport" ref={hostRef} aria-label={`${request.protocol.toUpperCase()} remote desktop`}>
    <canvas ref={canvasRef} className="remote-desktop-canvas" tabIndex={0} onKeyDown={(event) => sendKey(event, true)} onKeyUp={(event) => sendKey(event, false)} onPointerDown={capturePointer} onPointerUp={releasePointer} onPointerCancel={releasePointer} onPointerMove={(event) => event.buttons > 0 && sendPointer(event, true)} onWheel={sendWheel} onPaste={paste} onContextMenu={(event) => event.preventDefault()} />
    {remoteClipboard !== null && <div className="remote-desktop-clipboard" role="status" aria-live="polite"><div><strong>Remote clipboard received</strong><small>Review it before copying to this computer.</small></div><button type="button" className="outline-button" onClick={() => void copyRemoteClipboard()}><Copy size={13} />{clipboardCopied ? "Copied" : "Copy text"}</button><button type="button" className="outline-button" onClick={dismissRemoteClipboard}>Dismiss</button></div>}
    {error && <div className="remote-desktop-reconnect" role="alert"><div><strong>Remote desktop unavailable</strong><small>{error}</small></div><button type="button" className="outline-button" onClick={() => setConnectAttempt((attempt) => attempt + 1)}><RefreshCw size={13} />Reconnect</button></div>}
    {fullscreenError && <div className="remote-desktop-notice" role="status" aria-live="polite">{fullscreenError}</div>}
    <button type="button" className="remote-desktop-fullscreen" aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"} title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"} onClick={() => void toggleFullscreen()}>{isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button>
    <div className="remote-desktop-overlay"><span className="eyebrow">{request.protocol.toUpperCase()} / NATIVE HELPER</span><strong>{dimensions.width} × {dimensions.height}</strong><small>Click the canvas to focus · input stays inside the native protocol boundary</small>{capabilities && <small>{capabilities.clipboard ? "Clipboard available" : "Clipboard unavailable"} · {capabilities.serverResize ? "server resize" : "local scaling"}{capabilities.gateway ? " · Gateway" : ""} · {remoteDesktopTransportLabel(capabilities)}</small>}{request.protocol === "vnc" && <small>Server resolution is unchanged · viewport scaling is local</small>}</div>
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
      return <div key={`pane-${terminal.id}`} className={`terminal-pane terminal-layout-pane ${visible ? "active" : "terminal-pane-hidden"}${receiving ? " broadcast-pane" : ""}`} style={visible ? { ...style, backgroundColor } : undefined} aria-hidden={!visible} onMouseDown={() => onFocus(terminal.id)} onFocusCapture={() => onFocus(terminal.id)} onClick={() => onPaneClick(terminal.id)} onContextMenu={(event) => { if (terminal.remoteProtocol !== "rdp" && terminal.remoteProtocol !== "vnc") { event.preventDefault(); onPaneMenu(terminal.id, event.clientX, event.clientY); } }}>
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
  const [quickConnect, setQuickConnect] = useState<QuickConnectPreset | null>(null);
  const [wslTerminalOpen, setWslTerminalOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [tipsOpen, setTipsOpen] = useState(() => readUiPref("tipsSeen") !== "1" || readUiPref("tipsEveryStart") === "1");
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
  }));
  const terminalTheme = terminalThemes[terminalAppearance.palette === "follow" ? colorTheme : terminalAppearance.palette];
  const terminalFont = terminalFonts[terminalAppearance.font].family;
  const updateTerminalAppearance = useCallback((appearance: TerminalPreferences) => {
    writeUiPref("terminalFont", appearance.font);
    writeUiPref("terminalPalette", appearance.palette);
    writeUiPref("rightClickPaste", appearance.rightClickPaste ? "1" : "0");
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
  const [tabMenu, setTabMenu] = useState<{ id: string; x: number; y: number; inTerminal?: boolean } | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set(parsePinnedGroups(readUiPref("collapsedFolders"), 1000)));
  useEffect(() => {
    if (typeof sessionNotice !== "string") return;
    const timer = window.setTimeout(() => setSessionNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [sessionNotice]);
  useEffect(() => writeUiPref("collapsedFolders", JSON.stringify([...collapsedFolders])), [collapsedFolders]);
  const [createdFolders, setCreatedFolders] = useState<string[]>(() => parsePinnedGroups(readUiPref("folders"), 1000));
  useEffect(() => writeUiPref("folders", JSON.stringify(createdFolders)), [createdFolders]);
  const [sessionOrder, setSessionOrder] = useState<string[]>(() => parsePinnedGroups(readUiPref("sessionOrder"), 10_000));
  useEffect(() => writeUiPref("sessionOrder", JSON.stringify(sessionOrder)), [sessionOrder]);
  const [treeMenu, setTreeMenu] = useState<TreeMenu | null>(null);
  const [pinnedGroups, setPinnedGroups] = useState<string[]>(() => parsePinnedGroups(readUiPref("pinnedGroups")));
  const togglePinnedGroup = useCallback((path: string) => setPinnedGroups((current) => {
    const next = current.includes(path) ? current.filter((item) => item !== path) : [...current, path];
    writeUiPref("pinnedGroups", JSON.stringify(next));
    return next;
  }), []);
  const [groupRun, setGroupRun] = useState<GroupRun | null>(null);
  const groupCancelRef = useRef(false);
  const [mobaXtermImportOpen, setMobaXtermImportOpen] = useState(false);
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
  const [editingRemoteFile, setEditingRemoteFile] = useState<{ sessionId: string; document: RemoteTextDocument; stillConnected: () => boolean } | null>(null);
  const [remoteEditorQuitBlocked, setRemoteEditorQuitBlocked] = useState(false);
  const [sftpStatus, setSftpStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [localDropActive, setLocalDropActive] = useState(false);
  const [transfers, setTransfers] = useState<SshTransferEvent[]>([]);
  const [tunnels, setTunnels] = useState<SshTunnelEvent[]>([]);
  const [tunnelDraft, setTunnelDraft] = useState<{ kind: "local" | "remote" | "dynamic"; terminalId: string } | null>(null);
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

  const closeTips = () => {
    setTipsOpen(false);
    writeUiPref("tipsSeen", "1");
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
  const hasSshSession = remoteProtocol === "ssh" && !!remoteSessionId;
  const sftpDockVisible = hasSshSession && sftpDockOpen && activeView === "terminal" && !focusMode && !broadcastEnabled;
  const remoteFilesVisible = sftpDockVisible || (hasSshSession && activeView === "files");

  const detachedOptions = useCallback((label: string): DetachedOptions => ({
    label,
    colorTheme,
    terminal: { fontSize: settings.appearance.fontSize, fontFamily: terminalFont, cursorBlink: settings.terminal.cursorBlink, scrollback: settings.terminal.scrollbackLines, theme: terminalTheme },
    copyOnSelect: settings.terminal.copyOnSelect,
    rightClickPaste: terminalAppearance.rightClickPaste,
    confirmMultilinePaste: settings.general.confirmMultilinePaste,
  }), [colorTheme, settings.appearance.fontSize, settings.general.confirmMultilinePaste, settings.terminal, terminalAppearance.rightClickPaste, terminalFont, terminalTheme]);
  const detachedWindowsRef = useRef<DetachedWindows | null>(null);
  const detachedActionsRef = useRef({ detachedOptions, onMessage: (() => undefined) as (id: string, message: DetachedMessage) => void });
  useEffect(() => {
    if (!IS_TAURI) return;
    const windows = new DetachedWindows({
      source: (id) => {
        const instance = terminalInstancesRef.current.get(id);
        const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
        return instance && tab ? { terminal: instance.terminal, options: detachedActionsRef.current.detachedOptions(tab.label) } : null;
      },
      onMessage: (id, message) => detachedActionsRef.current.onMessage(id, message),
      onAttach: (id) => {
        setTerminalTabs((tabs) => tabs.map((terminal) => terminal.id === id ? { ...terminal, detached: undefined } : terminal));
        window.requestAnimationFrame(() => requestTerminalFocus(selectedTerminalIdRef.current));
      },
      onError: (_id, message) => setConnectionError(`The terminal window could not be opened: ${message}`),
    });
    detachedWindowsRef.current = windows;
    return () => windows.dispose();
  }, [requestTerminalFocus]);
  useEffect(() => {
    const windows = detachedWindowsRef.current;
    if (!windows) return;
    windows.keepOnly(new Set(terminalTabs.map((terminal) => terminal.id)));
    for (const terminal of terminalTabs) if (terminal.detached) windows.update(terminal.id, detachedOptions(terminal.label));
  }, [detachedOptions, terminalTabs]);
  const detachTerminal = useCallback((id: string) => {
    const tab = terminalTabsRef.current.find((terminal) => terminal.id === id);
    const terminal = terminalInstancesRef.current.get(id)?.terminal;
    if (!tab || !terminal || !detachedWindowsRef.current) return;
    detachedWindowsRef.current.open(id, tab.label);
    setTerminalTabs((tabs) => tabs.map((item) => item.id === id && !item.detached ? { ...item, detached: { cols: terminal.cols, rows: terminal.rows } } : item));
  }, []);

  useEffect(() => document.querySelector(".terminal-tab.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" }), [selectedTerminalId]);

  const toggleDetached = (id: string) => {
    if (terminalTabsRef.current.some((terminal) => terminal.id === id && terminal.detached)) detachedWindowsRef.current?.close(id);
    else detachTerminal(id);
  };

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
    });
    setTerminalTabs((current) => [...current, terminal]);
    setConnectionError(null);
    setSessionNotice(null);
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
    if (remoteSessionId && remoteProtocol === "ssh") {
      setActiveView("files");
      return;
    }
    setConnectionError("Open an SSH session before opening SFTP.");
    setQuickConnect({});
  }, [remoteProtocol, remoteSessionId]);

  const startMacroRecording = useCallback(() => {
    if (!selectedTerminalId || !activeTerminal || remoteProtocol === "rdp" || remoteProtocol === "vnc") return;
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
    setTerminalTabs((current) => current.map((terminal) => terminal.id === workspaceId && !terminal.pinnedLabel ? { ...terminal, label: safeTitle } : terminal));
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

  const handleTerminalInput = useCallback((workspaceId: string, terminalId: string, data: string, fromUser: boolean | undefined, alone = false) => {
    const state = terminalAuditStateRef.current.get(workspaceId);
    if (state === "closed" || state === "error") {
      if (data === "\r") closeTerminalRef.current(workspaceId);
      return;
    }
    if (!terminalId) return;
    if (fromUser === undefined && broadcastTargetsRef.current) {
      setConnectionError("Broadcast cannot identify keyboard input. Stop broadcast to continue typing in one terminal.");
      return;
    }
    // A terminal in its own window never types into the others.
    const broadcast = fromUser && !alone ? broadcastTargetsRef.current : null;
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

  const handleTerminalPaste = useCallback(async (workspaceId: string, nativeId: string | null, input: TerminalPasteSource, confirmationEnabled: boolean, alone = false) => {
    const approve = (data: string) => shouldConfirmTerminalPaste(data, confirmationEnabled)
      ? confirmAction("This paste contains multiple lines. The receiving shells may execute them. Send to the selected terminals?")
      : Promise.resolve(true);
    if (!IS_TAURI) return typeof input !== "string" || !await approve(input);
    const broadcast = alone ? null : broadcastTargetsRef.current;
    if (broadcast && (broadcastPausedRef.current || !broadcast.includes(workspaceId))) return true;
    const targetIds = [...new Set(broadcast ?? [workspaceId])];
    const source = terminalInstancesRef.current.get(workspaceId)?.terminal;
    const terminals = new Map(targetIds.map((id) => [id, terminalInstancesRef.current.get(id)?.terminal]));
    const lifecycle = pinMacroTargets([workspaceId, ...targetIds], nativeTerminalIdsRef.current, terminalGenerationsRef.current);
    const currentTargets = () => {
      if (!lifecycle || !macroTargetsStillBound(lifecycle, nativeTerminalIdsRef.current, terminalGenerationsRef.current) || lifecycle.some(({ workspaceId: id }) => terminalAuditStateRef.current.get(id) !== "connected")) return null;
      if (!nativeId || !source || (!alone && (broadcast !== broadcastTargetsRef.current || broadcastPausedRef.current)) || nativeTerminalIdsRef.current.get(workspaceId) !== nativeId || terminalInstancesRef.current.get(workspaceId)?.terminal !== source) return null;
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

  const handleDetachedMessage = (id: string, message: DetachedMessage) => {
    const nativeId = nativeTerminalIdsRef.current.get(id) ?? null;
    if (message.kind === "input") handleTerminalInput(id, nativeId ?? "", message.data, true, true);
    // The separate window already asked about several lines.
    if (message.kind === "paste") void handleTerminalPaste(id, nativeId, message.text, false, true);
    if (message.kind === "zoom") adjustTerminalFontSize(message.action);
    if (message.kind === "resize") {
      const { cols, rows } = message;
      setTerminalTabs((tabs) => tabs.some((terminal) => terminal.id === id && terminal.detached && (terminal.detached.cols !== cols || terminal.detached.rows !== rows))
        ? tabs.map((terminal) => terminal.id === id ? { ...terminal, detached: { cols, rows } } : terminal)
        : tabs);
    }
  };
  useEffect(() => { detachedActionsRef.current = { detachedOptions, onMessage: handleDetachedMessage }; });

  const findTerminalMatch = useCallback((direction: "next" | "previous", query = terminalSearchQuery) => {
    const instance = terminalInstancesRef.current.get(selectedTerminalIdRef.current);
    const term = query.trim();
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
    else instance.searchAddon.findNext(term, options);
  }, [terminalSearchCaseSensitive, terminalSearchQuery]);

  const updateTerminalSearch = useCallback((query: string) => {
    setTerminalSearchQuery(query);
    findTerminalMatch("next", query);
  }, [findTerminalMatch]);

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
    if (terminalSearchOpen && terminalSearchQuery.trim()) findTerminalMatch("next");
  }, [findTerminalMatch, selectedTerminalId, terminalSearchOpen, terminalSearchQuery]);

  const rememberClosed = useCallback((terminal: WorkspaceTerminal | undefined) => {
    if (!terminal) return;
    const spec = terminal.reopen ?? (terminal.remoteProtocol ? null : { kind: "local" as const, target: terminal.localTarget, label: terminal.label, savedId: terminal.savedId });
    if (spec) setClosedTabs((current) => pushClosed(current, spec));
  }, []);

  const closeOtherTerminals = useCallback((keepId: string) => {
    const kept = terminalTabs.find((terminal) => terminal.id === keepId);
    if (!kept) return;
    for (const terminal of terminalTabs) {
      if (terminal.id === keepId) continue;
      rememberClosed(terminal);
      nativeTerminalIdsRef.current.delete(terminal.id);
      terminalAuditStateRef.current.delete(terminal.id);
      terminalGenerationsRef.current.delete(terminal.id);
    }
    setBroadcastTargetIds((current) => current.filter((id) => id === keepId));
    if (broadcastTargetsRef.current?.some((id) => id !== keepId)) stopBroadcast();
    setTerminalTabs([kept]);
    setActiveTerminalId(keepId);
    setTerminalLayout({ kind: "pane", terminalId: keepId });
  }, [rememberClosed, stopBroadcast, terminalTabs]);

  const closeTerminal = useCallback((workspaceId: string) => {
    const tabs = terminalTabsRef.current;
    const closingIndex = tabs.findIndex((terminal) => terminal.id === workspaceId);
    if (closingIndex < 0) return;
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
      .catch((error) => setConnectionError(`Encrypted vault status could not be loaded: ${String(error)}`));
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

  const saveSettings = useCallback(async (next: AppSettings, appearance: TerminalPreferences) => {
    setSettingsError(null);
    try {
      const saved = IS_TAURI ? await invoke<AppSettings>("settings_save", { settings: next }) : next;
      setSettings(saved);
      setSettingsOpen(false);
      updateTerminalAppearance(appearance);
      setSessionNotice("Settings saved.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Settings could not be saved: ${String(error)}`);
    }
  }, [updateTerminalAppearance]);

  const saveMonitoringServers = useCallback(async (monitoringServers: MonitoringServer[]) => {
    const saved = await invoke<AppSettings>("settings_save", { settings: { ...settingsRef.current, monitoringServers } });
    settingsRef.current = saved;
    setSettings(saved);
  }, []);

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
      updateTerminalAppearance({ ...terminalAppearanceFromPrefs(null, null), rightClickPaste: false });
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
      setSessionNotice("Created and unlocked the encrypted vault. Lock it before leaving the computer unattended.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Encrypted vault could not be created: ${String(error)}`);
    }
  }, []);

  const unlockPortableVault = useCallback(async (passphrase: string) => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const status = await invoke<PortableVaultStatus>("portable_vault_unlock", { payload: { passphrase } });
      setPortableVaultStatus(status);
      setSessionNotice("Encrypted vault unlocked in native memory. The passphrase was not returned to the interface.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Encrypted vault could not be unlocked: ${String(error)}`);
    }
  }, []);

  const lockPortableVault = useCallback(async () => {
    if (!IS_TAURI) return;
    setSettingsError(null);
    try {
      const status = await invoke<PortableVaultStatus>("portable_vault_lock");
      setPortableVaultStatus(status);
      setSessionNotice("Encrypted vault locked and its native key material was released.");
      setConnectionError(null);
    } catch (error) {
      setSettingsError(`Encrypted vault could not be locked: ${String(error)}`);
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
      setSessionNotice(`Saved credential reference “${savedId}” in the encrypted vault.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Credential could not be saved: ${String(error)}`);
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
      setSessionNotice(`Deleted credential reference “${deletedId}” from the encrypted vault.`);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(`Credential could not be deleted: ${String(error)}`);
    }
  }, []);

  const saveConnection = useCallback(async (target: ConnectionTarget, { name, folder }: SaveAs) => {
    const saved = await invoke<SavedSession>(SAVE_COMMANDS[target.kind], { payload: { name, request: target.request } });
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
        ...(target.kind === "ssh" ? { savedId } : { profileId: savedId }),
        reopen: terminal.reopen?.kind === "ssh" ? { ...terminal.reopen, origin: { ...terminal.reopen.origin, savedId } } : terminal.reopen,
      }));
      setSessionNotice(`Saved ${save.name}.`);
    } catch (error) {
      setConnectionError(`Connected, but the session could not be saved: ${String(error)}`);
    }
  }, [saveConnection]);

  const saveOpenTab = async (id: string) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === id);
    if (!terminal?.unsaved) return;
    const name = await promptText("Save this session as", terminal.unsaved.kind === "ssh" ? `${terminal.unsaved.request.username}@${terminal.unsaved.request.host}` : terminal.label);
    requestTerminalFocus(selectedTerminalIdRef.current);
    if (name?.trim()) await saveTab(id, terminal.unsaved, { name: name.trim() });
  };

  // Resolves to null on success, or a failure used by direct and group opening.
  // shareFrom: native terminal id of an open SSH tab whose authenticated connection carries the new shell.
  const connectSsh = useCallback(async (request: SshConnectRequest, save?: SaveAs | null, label?: string, origin?: TerminalOrigin, shareFrom?: string): Promise<SshConnectFailure | null> => {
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
        ? await invoke<SshConnectResponse>("ssh_open_shared", { authEvents, sourceTerminalId: shareFrom, request: connectRequest })
        : await invoke<SshConnectResponse>("ssh_connect", { authEvents, request: connectRequest });
      recordAudit("sessionOpened", "SSH");
      const terminalLabel = save?.name ?? label ?? `${request.username}@${response.host}`;
      const terminal = createWorkspaceTerminal({
        label: terminalLabel,
        remoteSessionId: response.terminalId,
        remoteProtocol: "ssh",
        remoteHost: response.host,
        reopen: { kind: "ssh", request: reopenRequest, label: terminalLabel, origin },
        hue: origin?.hue,
        savedId: origin?.savedId,
        unsaved: origin?.savedId ? undefined : { kind: "ssh", request: reopenRequest },
      });
      setTerminalTabs((current) => [...current, terminal]);
      showTerminalTab(terminal.id);
      setQuickConnect(null);
      if (save) await saveTab(terminal.id, { kind: "ssh", request }, save);
      return null;
    } catch (error) {
      recordAudit("connectionFailed", "SSH");
      const failure = error && typeof error === "object" && "message" in error && typeof error.message === "string"
        ? error as SshConnectFailure
        : { message: String(error) };
      setConnectionError(failure.message);
      return failure;
    }
  }, [recordAudit, saveTab, showTerminalTab]);

  // Every hop may present a new key, so review them one at a time.
  const acceptedHostKeysRef = useRef<ObservedHostKey[]>([]);
  const connectNewSsh = useCallback(async (request: SshConnectRequest, save?: SaveAs): Promise<boolean> => {
    for (;;) {
      const failure = await connectSsh(request, save);
      if (!failure) return true;
      const key = failure.observedHostKey;
      if (!key) return false;
      const history = hostKeyHistory(key, [
        ...acceptedHostKeysRef.current,
        ...savedSessions.flatMap(({ hostname, port, pinned_fingerprint: fingerprint }) => fingerprint ? [{ host: hostname, port, fingerprint }] : []),
      ]);
      if (history === "changed") {
        setConnectionError(`The key of ${key.host}:${key.port} is not the one you trusted before. Someone may be intercepting the connection. If the server was reinstalled, update the key in its saved session.`);
        return false;
      }
      if (history === "new" && !await confirmAction(hostKeyQuestion([key], Boolean(save)), "Trust this server?", "Trust and connect")) return false;
      acceptedHostKeysRef.current.push(key);
      const pinned = pinObservedHostKey(request, key);
      if (!pinned) return false;
      request = pinned;
    }
  }, [connectSsh, savedSessions]);

  const connectTelnet = useCallback(async (request: TelnetConnectRequest, save?: SaveAs | null, profileId?: string): Promise<boolean> => {
    setConnectionError(null);
    setSessionNotice(null);
    if (!IS_TAURI) {
      setConnectionError("Telnet connections require the desktop runtime.");
      return false;
    }
    try {
      const response = await invoke<TelnetConnectResponse>("telnet_connect", { request });
      recordAudit("sessionOpened", "TELNET");
      const terminal = createWorkspaceTerminal({
        label: save?.name ?? `Telnet · ${response.host}`,
        remoteSessionId: response.terminalId,
        remoteProtocol: "telnet",
        remoteHost: response.host,
        profileId,
        unsaved: profileId ? undefined : { kind: "telnet", request },
      });
      setTerminalTabs((current) => [...current, terminal]);
      showTerminalTab(terminal.id);
      setQuickConnect(null);
      setSessionNotice("Connected over Telnet. This connection is unencrypted.");
      if (save) await saveTab(terminal.id, { kind: "telnet", request }, save);
      return true;
    } catch (error) {
      recordAudit("connectionFailed", "TELNET");
      setConnectionError(String(error));
      return false;
    }
  }, [recordAudit, saveTab, showTerminalTab]);

  const connectSerial = useCallback(async (request: SerialConnectRequest, save?: SaveAs | null, profileId?: string) => {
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
        label: save?.name ?? `Serial · ${response.device}`,
        remoteSessionId: response.terminalId,
        remoteProtocol: "serial",
        remoteHost: response.device,
        profileId,
        unsaved: profileId ? undefined : { kind: "serial", request },
      });
      setTerminalTabs((current) => [...current, terminal]);
      showTerminalTab(terminal.id);
      setQuickConnect(null);
      setSessionNotice(`Connected to ${response.device}. Serial traffic is not encrypted by MobaRust.`);
      if (save) await saveTab(terminal.id, { kind: "serial", request }, save);
    } catch (error) {
      recordAudit("connectionFailed", "SERIAL");
      setConnectionError(String(error));
    }
  }, [recordAudit, saveTab, showTerminalTab]);

  const connectRemoteDesktop = useCallback(async (request: RemoteDesktopConnectRequest, save?: SaveAs | null, profileId?: string) => {
    if (request.protocol === "vnc" && request.allowInsecureVnc && !await confirmAction("VNC over TCP is unencrypted. Continue only if this target is trusted or protected by an external tunnel?")) {
      return;
    }
    setConnectionError(null);
    setSessionNotice(null);
    recordAudit("sessionOpened", request.protocol.toUpperCase());
    const terminal = createWorkspaceTerminal({
      label: save?.name ?? `${request.protocol.toUpperCase()} · ${request.host}`,
      remoteProtocol: request.protocol,
      remoteHost: request.host,
      profileId,
      unsaved: profileId ? undefined : { kind: "desktop", request },
      remoteDesktopRequest: request,
    });
    setTerminalTabs((current) => [...current, terminal]);
    showTerminalTab(terminal.id);
    setQuickConnect(null);
    setSessionNotice(`${request.protocol.toUpperCase()} session queued. The native helper will report its actual connection state.`);
    if (save) await saveTab(terminal.id, { kind: "desktop", request }, save);
  }, [recordAudit, saveTab, showTerminalTab]);

  const submitConnection = useCallback(async (target: ConnectionTarget, save: SaveAs | undefined, connect: boolean) => {
    if (!connect && save) {
      try {
        await saveConnection(target, save);
        setQuickConnect(null);
        setConnectionError(null);
        setSessionNotice(`Saved ${save.name}.`);
      } catch (error) {
        setConnectionError(`The session could not be saved: ${String(error)}`);
      }
    } else if (target.kind === "ssh") await connectNewSsh(target.request, save);
    else if (target.kind === "telnet") await connectTelnet(target.request, save);
    else if (target.kind === "serial") await connectSerial(target.request, save);
    else await connectRemoteDesktop(target.request, save);
  }, [connectNewSsh, connectRemoteDesktop, connectSerial, connectTelnet, saveConnection]);

  /** One line at the top of the window. Resolves to true once the text has been used. */
  const connectFromText = useCallback(async (text: string): Promise<boolean> => {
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
    return connectNewSsh({ host, port, username, auth: { method: method === "agent" ? "agent" : "keyboardInteractivePrompt" }, environment: [], cols: 120, rows: 32 });
  }, [connectNewSsh, connectTelnet]);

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

  const exportSessions = useCallback(async () => {
    if (!IS_TAURI) return;
    if (!await confirmAction("Export session metadata? The file contains no passwords or private keys, but may include credential references, key paths, and known_hosts paths. Continue only if this destination is trusted.")) return;
    try {
      const json = await invoke<string>("session_export");
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(json);
        setSessionNotice("Secret-free session definitions copied to the clipboard; credential material is not included.");
      } else {
        await promptText("Copy this secret-free MobaRust session export", json, { multiline: true, readOnly: true });
      }
    } catch (error) {
      setConnectionError(`Session export failed: ${String(error)}`);
    }
  }, []);

  const importSessions = useCallback(async () => {
    if (!IS_TAURI) return;
    const json = await promptText("Paste a secret-free MobaRust session export JSON. Existing session IDs stay unchanged.", "", { multiline: true });
    if (!json?.trim()) return;
    try {
      const report = await invoke<SessionImportReport>("session_import", { payload: { json } });
      refreshSavedSessions();
      const message = `Imported ${report.importedCount} session${report.importedCount === 1 ? "" : "s"}${report.skipped.length > 0 ? ` · ${report.skipped.length} skipped` : ""}.`;
      setSessionNotice(report.skipped.length > 0 ? { message, details: report.skipped.slice(0, 20), total: report.skipped.length } : message);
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
    const startupCommand = session.startup_command?.trim();
    const macroAtApproval = macroRunRef.current;
    const stillAllowed = () => !macroAtApproval || (!macroCancelRef.current && macroRunRef.current === macroAtApproval);
    if (!startupPreapproved(session.id, startupCommand) && !await confirmSessionStartup(startupCommand, "the new local shell", stillAllowed)) return;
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
      await connectTelnet({
        host: session.hostname,
        port: session.port,
        terminal: profile.terminal,
        encoding: profile.encoding,
        columns: profile.columns,
        rows: profile.rows,
      }, null, session.id);
      return;
    }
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
      }, null, session.id);
    }
    if (session.protocol === "RDP" || session.protocol === "VNC") {
      const profile = session.remote_desktop_profile;
      if (!profile || session.port === 0) {
        setConnectionError("This remote desktop profile has no saved display parameters.");
        return;
      }
      const protocol = session.protocol.toLowerCase() as DesktopProtocol;
      const credentialId = session.auth.kind === "password" ? session.auth.credentialRef : undefined;
      if (protocol === "rdp" && (!session.username?.trim() || !credentialId?.trim())) {
        setConnectionError("Edit this RDP profile to set its username and select a vault credential, then reconnect.");
        return;
      }
      return connectRemoteDesktop({
        protocol,
        host: session.hostname,
        port: session.port,
        username: session.username ?? "",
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
      }, null, session.id);
    }
    const origin = { hue: groupHue(session.folder), savedId: session.id };
    let current = session;
    for (;;) {
      const request = requestFromSavedSession(current, catalog);
      if (!request) {
        const message = current.username?.trim() ? "This SSH profile has incomplete authentication or an unresolved, cyclic, or oversized jump chain (maximum 8 hosts)." : "This SSH profile has no username; edit it before connecting.";
        setConnectionError(message);
        return { message };
      }
      const result = await connectSsh(request, null, current.name, origin);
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
  }, [connectRemoteDesktop, connectSerial, connectSsh, connectTelnet, openSavedLocalSession, recordAudit, reviewSavedHostKeys, savedSessions, touchSavedSession]);

  const reopenSpec = useCallback((spec: ReopenSpec) => {
    if (spec.kind === "ssh") void connectSsh(spec.request, null, spec.label, spec.origin);
    else startNewTerminal(spec.target, spec.label, spec.savedId);
  }, [connectSsh, startNewTerminal]);

  const openSharedShell = useCallback((workspaceId: string) => {
    const terminal = terminalTabsRef.current.find((item) => item.id === workspaceId);
    if (!terminal?.remoteSessionId || terminal.reopen?.kind !== "ssh") return;
    void connectSsh(terminal.reopen.request, null, terminal.reopen.label, terminal.reopen.origin, terminal.remoteSessionId);
  }, [connectSsh]);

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
    closeTerminal(workspaceId);
    reopenSpec(spec);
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
    const tabs: RestorableTab[] = terminalTabs.flatMap((terminal): RestorableTab[] => {
      if (terminal.savedId) return [{ savedId: terminal.savedId, label: terminal.label }];
      const target = terminal.localTarget;
      if (terminal.remoteProtocol || target.type !== "default" || target.environment?.length || target.startupCommand) return [];
      return [{ shell: target.shell, cwd: target.cwd, label: terminal.label }];
    });
    writeUiPref("restoreTabsList", JSON.stringify(tabs.slice(0, 20)));
  }, [restoreTabs, terminalTabs]);

  useEffect(() => {
    if (tabsRestoredRef.current || !sessionsLoadedRef.current) return;
    tabsRestoredRef.current = true;
    if (!restoreTabs) return;
    const saved = parseRestoredTabs(readUiPref("restoreTabsList"));
    // The app always starts with one plain shell; let it stand in for the first saved plain shell.
    let plainShells = terminalTabsRef.current.filter((terminal) => !terminal.remoteProtocol && !terminal.savedId).length;
    const sessionsToOpen: SavedSession[] = [];
    for (const tab of saved) {
      if ("savedId" in tab) {
        const session = savedSessions.find((item) => item.id === tab.savedId);
        if (session) sessionsToOpen.push(session);
      } else if (plainShells > 0) plainShells -= 1;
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
      const entries = await invoke<RemoteEntry[]>("ssh_list_directory", {
        terminalId: sessionId,
        path,
      });
      if (!isCurrentRequest()) return;
      setRemoteEntries(entries);
      setRemotePath(path);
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
    const workspace = terminalTabsRef.current.find((terminal) => terminal.remoteProtocol === "ssh" && terminal.remoteSessionId === sessionId);
    const binding = workspace ? pinMacroTargets([workspace.id], nativeTerminalIdsRef.current, terminalGenerationsRef.current) : null;
    return () => {
      if (binding && macroTargetsStillBound(binding, nativeTerminalIdsRef.current, terminalGenerationsRef.current) && binding.every(({ workspaceId, nativeId }) => nativeId === sessionId && terminalAuditStateRef.current.get(workspaceId) === "connected")) return true;
      setSessionNotice("File action stopped because its SSH connection changed or closed. Reopen the file or action after reconnecting.");
      return false;
    };
  }, []);

  const openRemoteTextFile = useCallback(async (entry: RemoteEntry, encoding: RemoteTextDocument["encoding"]) => {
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
      setConnectionError(`Remote file could not be opened: ${String(error)}`);
    }
  }, [editingRemoteFile, pinRemoteFileConnection, remoteSessionId]);

  const closeRemoteEditor = useCallback(async () => {
    await invoke("remote_editor_set_open", { open: false });
    setEditingRemoteFile(null);
    setRemoteEditorQuitBlocked(false);
  }, []);

  const reloadRemoteTextFile = useCallback(async (dirty: boolean) => {
    if (!editingRemoteFile) throw new Error("Reopen the file before reloading.");
    const reloaded = await reloadRemoteEditorDocument({
      dirty,
      confirmDiscard: () => confirmAction("Reload this file from the server? Unsaved local changes will be discarded only if the read succeeds."),
      stillConnected: editingRemoteFile.stillConnected,
      read: () => invoke<RemoteTextDocument>("ssh_open_remote_text_file", {
        terminalId: editingRemoteFile.sessionId,
        path: editingRemoteFile.document.path,
        encoding: editingRemoteFile.document.encoding,
      }),
    });
    if (!reloaded) return null;
    setEditingRemoteFile((current) => current === editingRemoteFile ? { ...current, document: reloaded } : current);
    setSessionNotice(`Reloaded ${reloaded.path}.`);
    return reloaded;
  }, [editingRemoteFile]);

  const saveRemoteTextFile = useCallback(async (content: string, encoding: RemoteTextDocument["encoding"]) => {
    if (!editingRemoteFile) return;
    if (!editingRemoteFile.stillConnected()) throw new Error("The SSH connection changed or closed. Reopen the file before saving.");
    const sessionId = editingRemoteFile.sessionId;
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
  }, [editingRemoteFile, loadRemoteDirectory, remotePath]);

  const saveRemoteTextFileAs = useCallback(async (path: string, content: string, encoding: RemoteTextDocument["encoding"], overwrite: boolean) => {
    if (!editingRemoteFile) return;
    if (!editingRemoteFile.stillConnected()) throw new Error("The SSH connection changed or closed. Reopen the file before saving.");
    const sessionId = editingRemoteFile.sessionId;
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
  }, [editingRemoteFile, loadRemoteDirectory, remotePath]);

  const startDownload = useCallback(async (entry: RemoteEntry, protocol: TransferProtocol) => {
    if (!remoteSessionId) return;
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
      setSessionNotice("Download setup stopped because the active SSH session changed.");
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

  const startUpload = useCallback(async (protocol: TransferProtocol, pickerKind: LocalUploadPickerKind = "files", droppedPaths: string[] = []) => {
    if (!remoteSessionId) return;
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
        setSessionNotice("Upload setup stopped because the active SSH session changed.");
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
          request: { remotePath: destination, localPath, protocol, overwrite, recursive: protocol === "sftp" },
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
      const inside = activeView === "files" || !!bounds && dropHitsPanel(event.payload.position, bounds, window.devicePixelRatio, navigator.platform.includes("Win"));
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
  }, [activeView, remoteFilesVisible, startUpload, terminalStatus]);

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
    if (!stillConnected() || !await confirmAction(`Delete remote ${kind} ${quoteRemotePromptPath(entry.path)}?${details}`) || !stillConnected() || remoteSessionIdRef.current !== remoteSessionId) return;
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

  const startTunnel = async (request: { bindHost: string; bindPort: number; targetHost?: string; targetPort?: number }) => {
    if (!tunnelDraft) return;
    // Keep the dialog attached to the connection chosen when it opened.
    if (remoteSessionIdRef.current !== tunnelDraft.terminalId) throw new Error("The SSH session changed. Close this dialog and select the intended session.");
    await invoke(`ssh_start_${tunnelDraft.kind}_forward`, { terminalId: tunnelDraft.terminalId, request });
    setTunnelDraft(null);
    setConnectionError(null);
    setActiveView("tunnels");
  };

  const cancelTunnel = useCallback(async (tunnelId: string) => {
    try {
      await invoke("ssh_cancel_tunnel", { tunnelId });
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
    void listen<SshTunnelEvent>("ssh://tunnel", (event) => {
      setTunnels((current) => {
        const next = current.filter((tunnel) => tunnel.tunnelId !== event.payload.tunnelId);
        return retainOperationHistory([...next, event.payload], (tunnel) => ["stopped", "failed"].includes(tunnel.state), 20);
      });
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch((error) => {
      if (!disposed) setConnectionError(`SSH tunnel updates are unavailable: ${String(error)}`);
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
    const previous = lastRemoteDirectory.current;
    void loadRemoteDirectory(previous?.sessionId === remoteSessionId ? previous.path : ".");
  }, [loadRemoteDirectory, remoteFilesVisible, remoteSessionId, terminalStatus]);

  useEffect(() => {
    if (!IS_TAURI) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<"close-remote-editor" | "closing">("app://shutdown", ({ payload }) => {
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
    const isEmergency = (event: KeyboardEvent) => event.key === "Escape" || matchesShortcut(event, settings.keyboard.emergencyBroadcastDisable);
    const onEmergencyKeyDown = (event: KeyboardEvent) => {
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
  }, [activeTerminalId, activeView, adjustTerminalFontSize, broadcastOpen, cancelMacro, closeBroadcastSettings, closeTerminal, closeTerminalSearch, closing, copyTerminalSelection, cycleTerminal, editingRemoteFile, focusPane, macroRecording, macroRun, moveTerminal, openSplit, renameTerminal, reopenClosedTerminal, requestTerminalFocus, selectedTerminalId, settings.keyboard, showTerminalTab, startNewTerminal, stopBroadcast, stopMacroRecording, terminalLayout, terminalSearchOpen, terminalTabs]);

  const rowFolder = (row: SessionListItem) => normalizeFolder(row.folder, "Unfiled");
  const remoteFolders = useMemo(() => folderTree(sessionRows.filter((row) => row.type !== "LOCAL").map((row) => normalizeFolder(row.folder, "Unfiled")), createdFolders), [createdFolders, sessionRows]);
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
      setConnectionError(`The session could not be moved: ${String(error)}`);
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
    const name = await askFolder(parent ? `Name of the new folder inside “${parent}”` : "Name of the new folder");
    if (!name) return;
    const path = parent ? `${parent}/${name}` : name;
    setCreatedFolders((current) => current.includes(path) ? current : [...current, path]);
    if (parent) setCollapsedFolders((current) => new Set([...current].filter((folder) => !inFolder(parent, folder))));
  };

  /** Gives every folder and session below `from` its new place. */
  const relocateFolder = async (from: string, place: (folder: string) => string) => {
    const groups = new Map<string, string[]>();
    for (const row of sessionRows) {
      if (row.type === "LOCAL" || !row.id || !inFolder(rowFolder(row), from)) continue;
      const to = place(rowFolder(row));
      groups.set(to, [...(groups.get(to) ?? []), row.id]);
    }
    try {
      for (const [folder, ids] of groups) await moveSessions(ids, folder);
      const renamed = (folders: Iterable<string>) => [...new Set([...folders].map((folder) => inFolder(folder, from) ? place(folder) : folder).filter(Boolean))];
      setCreatedFolders(renamed);
      setCollapsedFolders((current) => new Set(renamed(current)));
      const pinned = renamed(pinnedGroups);
      writeUiPref("pinnedGroups", JSON.stringify(pinned));
      setPinnedGroups(pinned);
    } catch (error) {
      setConnectionError(`The folder could not be changed completely: ${String(error)}`);
    } finally {
      refreshSavedSessions();
    }
  };

  const renameFolder = async (path: string) => {
    const next = await askFolder("New folder name. Use / to put it inside another folder.", path);
    if (!next || next === path) return;
    if (inFolder(next, path)) {
      setConnectionError("A folder cannot be moved inside itself.");
      return;
    }
    if (remoteFolders.some((folder) => folder.path === next) && !await confirmAction(`“${next}” already exists. Move everything from “${path}” into it?`)) return;
    await relocateFolder(path, (folder) => movedFolder(folder, path, next));
  };

  const deleteFolder = async (path: string) => {
    const parent = path.split("/").slice(0, -1).join("/");
    const total = remoteFolders.find((folder) => folder.path === path)?.total ?? 0;
    if (total > 0 && !await confirmAction(`Delete the folder “${path}”? Its ${total} session${total === 1 ? "" : "s"} will move to “${parent || "Unfiled"}”.`)) return;
    await relocateFolder(path, () => parent);
  };

  const treeMenuItems = (menu: TreeMenu): MenuItem[] => {
    if (menu.kind === "root") return [
      { label: "New session…", onSelect: () => setQuickConnect({}) },
      { label: "New folder…", onSelect: () => void createFolder() },
      { label: "Edit several sessions…", disabled: savedSessions.length === 0, onSelect: () => setBatchEditorOpen(true) },
    ];
    if (menu.kind === "folder") {
      const { path } = menu;
      const rows = sessionRows.filter((row) => row.type !== "LOCAL" && rowFolder(row) === path).flatMap(({ id }) => id ?? []);
      const sshCount = sessionRows.filter((row) => row.type === "SSH" && inFolder(rowFolder(row), path)).length;
      return [
        { label: `Open all (${sshCount})`, disabled: sshCount === 0 || groupRunning, onSelect: () => void openSessionGroup(path) },
        { label: "New session here…", onSelect: () => setQuickConnect({ folder: path === "Unfiled" ? undefined : path }) },
        ...(path === "Unfiled" ? [] : [{ label: "New folder inside…", onSelect: () => void createFolder(path) }]),
        { label: "Rename or move folder…", onSelect: () => void renameFolder(path) },
        { label: "Sort by name", disabled: !rows.some((id) => sessionOrder.includes(id)), onSelect: () => setSessionOrder((order) => order.filter((id) => !rows.includes(id))) },
        ...(path === "Unfiled" ? [] : [{ label: "Delete folder…", onSelect: () => void deleteFolder(path) }]),
      ];
    }
    const { id } = menu;
    const row = sessionRows.find((item) => item.id === id);
    const session = savedSessions.find((item) => item.id === id);
    if (!row || !session) return [];
    if (menu.kind === "move") return [
      { label: "New folder…", onSelect: () => void askFolder("Name of the new folder").then((folder) => { if (folder) void moveSessionTo(id, folder); }) },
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
      { label: row.type === "LOCAL" ? "Open" : "Connect", onSelect: () => void connectSavedSession(session, true) },
      { label: "Edit…", onSelect: () => setEditingSession(session) },
      ...(credentialId ? [{ label: "Show password", onSelect: () => void showSavedPassword(credentialId).catch((error) => setConnectionError(`The password could not be shown: ${String(error)}`)) }] : []),
      { label: "Duplicate…", onSelect: () => void duplicateSavedSession(session).catch((error) => setConnectionError(`The session could not be copied: ${String(error)}`)) },
      ...(row.type === "LOCAL" ? [] : [{ label: "Move to folder…", onSelect: () => setTreeMenu({ ...menu, kind: "move" as const }) }]),
      { label: "Move up", ...swap(-1) },
      { label: "Move down", ...swap(1) },
      { label: row.favorite ? "Remove from favorites" : "Add to favorites", onSelect: () => void toggleFavorite(row) },
      { label: "Delete…", onSelect: () => void deleteSavedSession(session) },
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
  const filteredSessions = useMemo(() => {
    const matching = sessionRows.filter((session) => {
      const matchesSearch = `${session.name} ${session.detail} ${session.type} ${session.tags.join(" ")}`.toLowerCase().includes(deferredSearch.toLowerCase());
      return matchesSearch && (!favoritesOnly || session.favorite) && (!recentOnly || session.lastUsedAt != null);
    });
    return recentOnly ? matching.sort((first, second) => (second.lastUsedAt ?? 0) - (first.lastUsedAt ?? 0)) : orderSessions(matching, sessionOrder);
  }, [deferredSearch, favoritesOnly, recentOnly, sessionOrder, sessionRows]);
  const shownFolders = search || favoritesOnly || recentOnly ? NO_FOLDERS : createdFolders;
  const localSessionCount = filteredSessions.filter((session) => session.type === "LOCAL").length;
  const remoteSessionCount = filteredSessions.filter((session) => session.type !== "LOCAL").length;
  // The session tree can hold thousands of imported rows: rebuild it only when its data changes, not on every app render.
  const sessionActionsRef = useRef({ savedSessions, connectSavedSession, openSavedLocalSession, startNewTerminal, deleteSavedSession, toggleFavorite, openSessionGroup });
  useEffect(() => {
    sessionActionsRef.current = { savedSessions, connectSavedSession, openSavedLocalSession, startNewTerminal, deleteSavedSession, toggleFavorite, openSessionGroup };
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
                if (saved) setEditingSession(saved);
              } : undefined} onDelete={session.id ? () => {
                const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                if (saved) void sessionActionsRef.current.deleteSavedSession(saved);
              } : undefined} onToggleFavorite={() => void sessionActionsRef.current.toggleFavorite(session)} />
            ))}
            {(remoteSessionCount > 0 || shownFolders.length > 0) && <div className="folder-heading muted-folder"><ChevronDown size={13} /> Servers <span>{remoteSessionCount}</span></div>}
            {(() => {
              const remoteRows = filteredSessions.filter((session) => session.type === "SSH" || session.type === "TELNET" || session.type === "SERIAL" || session.type === "RDP" || session.type === "VNC");
              const grouped = new Map(groupSessionsByFolder(remoteRows).map(([folder, sessions]) => [normalizeFolder(folder, "Unfiled"), sessions] as const));
              const nodes = folderTree(remoteRows.map((session) => normalizeFolder(session.folder, "Unfiled")), shownFolders);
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
                    {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}<Folder size={12} /> <span className="folder-name">{node.name}</span>
                  </button>
                  {sshCount > 0 && <button type="button" className="folder-open-all" aria-label={`Open all ${sshCount} SSH sessions in ${node.path}`} title={`Open all ${sshCount} SSH session${sshCount === 1 ? "" : "s"} (${GROUP_OPEN_CONCURRENCY} at a time)`} disabled={groupRunning} onClick={() => void sessionActionsRef.current.openSessionGroup(node.path, ids)}><Play size={11} /></button>}
                  {sshCount > 1 && <button type="button" className="folder-open-all" aria-label={`Choose sessions to open in ${node.path}`} title="Choose sessions to open" disabled={groupRunning} onClick={() => setGroupPickScope({ path: node.path, ids })}><ListChecks size={11} /></button>}
                  <button type="button" className={`folder-open-all folder-pin ${pinnedGroups.includes(node.path) ? "selected" : ""}`} aria-pressed={pinnedGroups.includes(node.path)} aria-label={`${pinnedGroups.includes(node.path) ? "Unpin" : "Pin"} group ${node.path}`} title={pinnedGroups.includes(node.path) ? "Unpin group" : "Pin group to the top"} onClick={() => togglePinnedGroup(node.path)}><Star size={11} fill={pinnedGroups.includes(node.path) ? "currentColor" : "none"} /></button>
                  <span>{node.total}</span>
                </div>) });
                for (const session of sessions) items.push({ key: `session:${session.id ?? session.name}`, height: SESSION_ITEM_HEIGHT, depth: node.depth, node: (
                  <SessionRow {...session} active={session.id === activeSavedId} accent={sessionAccents.get(session.id ?? "")} onSelect={() => {
                    const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                    if (saved) void sessionActionsRef.current.connectSavedSession(saved, true);
                  }} onEdit={session.id ? () => {
                    const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                    if (saved) setEditingSession(saved);
                  } : undefined} onDelete={session.id ? () => {
                    const saved = sessionActionsRef.current.savedSessions.find((item) => item.id === session.id);
                    if (saved) void sessionActionsRef.current.deleteSavedSession(saved);
                  } : undefined} onToggleFavorite={() => void sessionActionsRef.current.toggleFavorite(session)} />) });
              }
              const pinned = pinnedGroups.filter((path) => nodes.some((node) => node.path === path));
              return <>
                {pinned.length > 0 && <div className="pinned-groups" aria-label="Pinned groups">{pinned.map((path) => {
                  const ids = sshIdsByFolder.get(path) ?? [];
                  const count = ids.length;
                  return <div key={path} className="pinned-group" style={{ "--folder-hue": groupHue(path) } as CSSProperties}>
                    <Star size={11} fill="currentColor" aria-hidden="true" /><span className="pinned-group-name" title={path}>{path}</span>
                    {count > 0 && <button type="button" className="folder-open-all" aria-label={`Open all ${count} SSH sessions in pinned group ${path}`} title={`Open all ${count} (${GROUP_OPEN_CONCURRENCY} at a time)`} disabled={groupRunning} onClick={() => void sessionActionsRef.current.openSessionGroup(path, ids)}><Play size={11} /></button>}
                    {count > 1 && <button type="button" className="folder-open-all" aria-label={`Choose sessions to open in pinned group ${path}`} title="Choose sessions to open" disabled={groupRunning} onClick={() => setGroupPickScope({ path, ids })}><ListChecks size={11} /></button>}
                    <span className="pinned-group-count">{count}</span>
                  </div>;
                })}</div>}
                <VirtualRows items={items} />
              </>;
            })()}
  </>, [activeSavedId, collapsedFolders, filteredSessions, groupRunning, localSessionCount, pinnedGroups, remoteSessionCount, search, sessionAccents, shownFolders, togglePinnedGroup]);
  const activeTransferCount = transfers.filter((transfer) => !["completed", "cancelled", "failed"].includes(transfer.state)).length;
  const activeTunnelCount = tunnels.filter((tunnel) => !["stopped", "failed"].includes(tunnel.state)).length;
  const sshTerminals = terminalTabs.flatMap(({ id, label, remoteProtocol: protocol, remoteSessionId: sessionId, savedId, status, pinnedLabel, unsaved }): MonitoredTerminal[] => protocol === "ssh" && sessionId ? [{ id, label: savedSessions.find((session) => session.id === savedId)?.name ?? (!pinnedLabel && unsaved?.kind === "ssh" ? `${unsaved.request.username}@${unsaved.request.host}` : label), sessionId, connected: status === "connected" }] : []);
  const isDesktopTab = remoteProtocol === "rdp" || remoteProtocol === "vnc";
  const listingMatches = remoteListingSessionId === remoteSessionId;
  const visibleSftpStatus = terminalStatus !== "connected" ? "idle" : listingMatches ? sftpStatus : "loading";
  const remoteFiles = remoteFilesVisible && <RemoteFilesView
    docked={sftpDockVisible}
    entries={visibleSftpStatus === "ready" ? remoteEntries : []}
    path={listingMatches ? remotePath : "."}
    status={visibleSftpStatus}
    error={(!sftpDockVisible ? connectionError : null) ?? (visibleSftpStatus === "error" ? remoteDirectoryError : null)}
    localDropActive={visibleSftpStatus === "ready" && localDropActive}
    transfers={transfers.filter((transfer) => transfer.terminalId === remoteSessionId)}
    onSwitchView={() => setActiveView(sftpDockVisible ? "files" : "terminal")}
    onNavigate={navigateRemote}
    onDownload={startDownload}
    onUpload={startUpload}
    onCreateDirectory={createRemoteDirectory}
    onRename={renameRemote}
    onDelete={deleteRemote}
    onSetPermissions={setRemotePermissions}
    onCopyPath={copyRemotePath}
    onEdit={openRemoteTextFile}
    onCancelTransfer={cancelTransfer}
    onRetryTransfer={retryTransfer}
  />;

  const renderTerminalPane = useCallback((terminal: WorkspaceTerminal) => {
    const isDesktop = (terminal.remoteProtocol === "rdp" || terminal.remoteProtocol === "vnc") && terminal.remoteDesktopRequest;
    return isDesktop ? <RemoteDesktopViewport workspaceId={terminal.id} instanceKey={terminal.instanceKey} request={terminal.remoteDesktopRequest!} onStatusChange={handleTerminalStatus} onNativeTerminalId={handleNativeTerminalId} /> : <>{terminal.detached && <div className="terminal-detached">
      <strong>{terminal.label} is in its own window</strong>
      <span>The session keeps running. Closing that window brings it back here.</span>
      <div>
        <button type="button" className="primary-button" onClick={() => detachedWindowsRef.current?.close(terminal.id)}><PanelBottom size={14} /> Bring back</button>
        <button type="button" className="outline-button" onClick={() => detachTerminal(terminal.id)}><ExternalLink size={14} /> Show window</button>
      </div>
    </div>}<TerminalViewport detachedSize={terminal.detached} onZoom={adjustTerminalFontSize} label={terminal.label} theme={terminalTheme} fontFamily={terminalFont} workspaceId={terminal.id} instanceKey={terminal.instanceKey} remoteSessionId={terminal.remoteSessionId} remoteProtocol={terminal.remoteProtocol} localTarget={terminal.localTarget} fontSize={settings.appearance.fontSize} scrollbackLines={settings.terminal.scrollbackLines} cursorBlink={settings.terminal.cursorBlink} copyOnSelect={settings.terminal.copyOnSelect} confirmMultilinePaste={settings.general.confirmMultilinePaste} rightClickPaste={terminalAppearance.rightClickPaste} onStatusChange={handleTerminalStatus} onNativeTerminalId={handleNativeTerminalId} onInput={handleTerminalInput} onTerminalPaste={handleTerminalPaste} onTerminalReady={handleTerminalReady} onTerminalDisposed={handleTerminalDisposed} onSearchResults={handleSearchResults} onTitleChange={handleTerminalTitle} onBell={handleTerminalBell} /></>;
  }, [adjustTerminalFontSize, detachTerminal, terminalTheme, terminalFont, handleTerminalPaste, handleNativeTerminalId, handleSearchResults, handleTerminalBell, handleTerminalDisposed, handleTerminalInput, handleTerminalReady, handleTerminalStatus, handleTerminalTitle, settings.appearance.fontSize, settings.general.confirmMultilinePaste, settings.terminal.copyOnSelect, settings.terminal.cursorBlink, settings.terminal.scrollbackLines, terminalAppearance.rightClickPaste]);

  if (closing) return <main className={`app-shell shutdown-state theme-${colorTheme}`}><section role="status" aria-live="polite"><LoaderCircle className="spin" size={24} aria-hidden="true" /><h1>Closing MobaRust</h1><p>Closing local terminals and finishing SSH file cleanup before exiting.</p></section></main>;

  return (
    <main className={`app-shell ${sidebarOpen ? "" : "sidebar-collapsed"} ${focusMode ? "focus-mode" : ""} ${railOpen ? "rail-open" : ""} theme-${colorTheme}`} style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties} onClick={() => tabMenu && setTabMenu(null)}>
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
          {!IS_TAURI && <span className="muted">Browser preview</span>}
        </div>
        <div className="topbar-actions">
          <button className="topbar-command" onClick={() => startNewTerminal()} title="New local terminal"><TerminalIcon size={14} /> New terminal <kbd>{formatShortcut(settings.keyboard.newTerminal)}</kbd></button>
          <button className="topbar-command" onClick={() => setPaletteOpen(true)} title="Command palette"><Command size={14} /> Commands <kbd>{formatShortcut(settings.keyboard.commandPalette)}</kbd></button>
          <MenuButton className="topbar-command" label="Tools" items={[
            { label: "Macros", hint: formatShortcut(settings.keyboard.openMacros), onSelect: () => setMacrosOpen(true) },
            { label: "Snippets", onSelect: () => setSnippetsOpen(true) },
            { label: "Credential vault", onSelect: () => setCredentialsOpen(true) },
            { label: "Network diagnostics", onSelect: () => setActiveView("diagnostics") },
            { label: "Audit history", onSelect: () => setActiveView("audit") },
            { label: "Tips", onSelect: () => setTipsOpen(true) },
          ]}><Wrench size={14} /> Tools <ChevronDown size={12} /></MenuButton>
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

      <div className="app-body">
        <aside className="sidebar">
          <div className="sidebar-toolbar">
            <button className="sidebar-toggle" onClick={() => setSidebarOpen(false)} aria-label="Collapse sidebar">
              <PanelLeftClose size={16} />
            </button>
            <button className="new-button" onClick={() => setQuickConnect({})}>
              <Plus size={15} strokeWidth={2.4} />
              <span>New connection</span>
              <span className="shortcut">{formatShortcut(settings.keyboard.quickConnect)}</span>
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

          <div className="session-list" onContextMenu={openTreeMenu} onPointerDown={(event) => { if (!recentOnly) startSessionDrag(event, (id, drop) => void dropSession(id, drop)); }}>
            <div className="list-heading"><span>{recentOnly ? "Recent sessions" : favoritesOnly ? "Favorite sessions" : "Sessions"}</span><MenuButton buttonRef={batchEditorButtonRef} className="session-menu-button" label="Add, import and manage sessions" items={[
              { label: "New session…", onSelect: () => setQuickConnect({}) },
              { label: "New folder…", onSelect: () => void createFolder() },
              { label: "Import from MobaXterm…", disabled: !!sessionListError, onSelect: () => setMobaXtermImportOpen(true) },
              { label: "Import OpenSSH config…", disabled: !!sessionListError, onSelect: importOpenSshConfig },
              { label: "Import MobaRust export…", disabled: !!sessionListError, onSelect: importSessions },
              { label: "Export sessions…", disabled: !!sessionListError, onSelect: exportSessions },
              { label: "Edit several sessions…", disabled: !IS_TAURI || !!sessionListError || savedSessions.length === 0, onSelect: () => setBatchEditorOpen(true) },
            ]}>Manage <ChevronDown size={12} /></MenuButton></div>
            {sessionListError && <div className="connect-error" role="alert">
              <span>{sessionListError.message}</span>
              <div><button type="button" className="outline-button" onClick={refreshSavedSessions}>Retry</button>{" "}
                {sessionListError.canRestore && <button type="button" className="outline-button" onClick={restoreSessions}>Restore export</button>}</div>
            </div>}
            {sessionTree}
            {!sessionListError && filteredSessions.length === 0 && (search || favoritesOnly || recentOnly) && <div className="empty-search">No matching sessions</div>}
            {IS_TAURI && sessionsLoadedRef.current && !sessionListError && savedSessions.every((session) => session.protocol === "LOCAL") && !search && !favoritesOnly && !recentOnly && <div className="first-run">
              <strong>Add your servers</strong>
              <p>Bring the sessions you already have, or connect to one now.</p>
              <button type="button" className="primary-button" onClick={() => setMobaXtermImportOpen(true)}>Import from MobaXterm</button>
              <button type="button" className="outline-button" onClick={importOpenSshConfig}>Import OpenSSH config</button>
              <button type="button" className="outline-button" onClick={() => setQuickConnect({})}>Connect to a server</button>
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
          {!sidebarOpen && <button className="floating-sidebar-button" onClick={() => setSidebarOpen(true)} aria-label="Expand sidebar"><PanelLeftClose size={16} /></button>}
          <div className="workspace-messages">
          {connectionError && !quickConnect && activeView !== "files" && <div className="connect-error workspace-error" role="alert"><span>{connectionError}</span><button type="button" className="icon-button" aria-label="Dismiss error" onClick={() => setConnectionError(null)}><X size={14} /></button></div>}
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
                {(sshTerminals.length > 0 || activeView === "monitor") && <button type="button" id="workspace-tab-monitor" aria-controls="workspace-view-panel" tabIndex={activeView === "monitor" ? 0 : -1} className={activeView === "monitor" ? "selected" : ""} onClick={() => setActiveView("monitor")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "monitor"}><Gauge size={15} /> Monitor</button>}
                {activeView === "diagnostics" && <button type="button" id="workspace-tab-diagnostics" aria-controls="workspace-view-panel" tabIndex={activeView === "diagnostics" ? 0 : -1} className={activeView === "diagnostics" ? "selected" : ""} onClick={() => setActiveView("diagnostics")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "diagnostics"}><Activity size={15} /> Diagnostics</button>}
                <button type="button" id="workspace-tab-transfers" aria-controls="workspace-view-panel" tabIndex={activeView === "transfers" ? 0 : -1} className={activeView === "transfers" ? "selected" : ""} onClick={() => setActiveView("transfers")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "transfers"}><ArrowDownToLine size={15} /> Transfers{activeTransferCount > 0 && <span className="tab-badge">{activeTransferCount}</span>}</button>
                {activeView === "audit" && <button type="button" id="workspace-tab-audit" aria-controls="workspace-view-panel" tabIndex={activeView === "audit" ? 0 : -1} className={activeView === "audit" ? "selected" : ""} onClick={() => setActiveView("audit")} onKeyDown={handleWorkspaceTabKeyDown} role="tab" aria-selected={activeView === "audit"}><History size={15} /> Audit</button>}
              </div>

              <section hidden={activeView !== "terminal"} className="terminal-card" aria-label="Terminal workspace">
                  <div className="terminal-toolbar">
                    <div className="terminal-tab-strip" role="group" aria-label="Terminal sessions" onWheel={(event) => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY; }}>{terminalTabs.map((terminal) => {
                      const selected = terminal.id === selectedTerminalId;
                      const accent = sessionAccentOptions[sessionAccents.get(terminal.savedId ?? terminal.profileId ?? "") ?? "default"].hue ?? terminal.hue;
                      return (
                        <div key={terminal.id} className={`terminal-tab ${selected ? "selected" : ""}`} style={accent ? { "--tab-hue": accent } as CSSProperties : undefined} title={terminal.remoteHost ? `${terminal.label} · ${terminal.remoteHost}` : terminal.label}
                          onAuxClick={(event) => { if (event.button === 1) { event.preventDefault(); closeTerminal(terminal.id); } }}
                          onContextMenu={(event) => { event.preventDefault(); setTabMenu({ id: terminal.id, x: event.clientX, y: event.clientY }); }}>
                          <button type="button" className="terminal-tab-select" aria-pressed={selected} onClick={() => showTerminalTab(terminal.id)}>
                            <span className={`terminal-tab-dot terminal-tab-dot-${terminal.status}`} />
                            <span>{terminal.label}</span>
                            <span className="terminal-tab-meta">{terminal.status === "connected" && terminal.remoteProtocol === "ssh" ? null : terminal.status === "connected" ? terminal.remoteProtocol ?? localShellLabel(terminal.localTarget) ?? "local" : terminal.status}</span>
                          </button>
                          <button type="button" className="terminal-tab-close" aria-label={`Close ${terminal.label}`} title={`Close ${terminal.label}`} onClick={() => closeTerminal(terminal.id)}><X size={13} /></button>
                        </div>
                      );
                    })}</div>
                  <div className="terminal-toolbar-actions">{hasSshSession && !focusMode && !broadcastEnabled && <button type="button" className="sftp-dock-toggle" aria-label="Files beside terminal" aria-pressed={sftpDockOpen} title="Files beside terminal" onClick={toggleSftpDock}><FolderOpen size={14} /> Files</button>}<button type="button" className={`terminal-broadcast-button ${broadcastEnabled ? "active" : ""}`} aria-label="Broadcast: type in several terminals at once" title="Type in several terminals at once" onClick={() => { stopBroadcast(); setBroadcastOpen(true); }}><Radio size={14} /> {activeBroadcastTargets ? `${activeBroadcastTargets.length} targets` : "Broadcast"}</button><button type="button" className="terminal-new-tab" aria-label="New terminal tab" title="New terminal tab" onClick={() => startNewTerminal()}><Plus size={14} /></button><button type="button" aria-label="Split terminal right" title="Split right" onClick={() => openSplit("right")}><PanelRight size={14} /></button><button type="button" aria-label="Split terminal down" title="Split down" onClick={() => openSplit("down")}><PanelBottom size={14} /></button><button type="button" aria-label={focusMode ? "Exit focus mode" : "Maximize terminal"} aria-pressed={focusMode} title={`${focusMode ? "Restore layout" : "Maximize terminal"} (${formatShortcut("Mod+Shift+Enter")})`} onClick={() => setFocusMode((current) => !current)}>{focusMode ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</button><MenuButton label="More terminal actions" items={[
                    ...(IS_TAURI ? [{ label: activeTerminal?.detached ? "Bring back to this window" : "Move to its own window", disabled: isDesktopTab || !activeTerminal, onSelect: () => toggleDetached(selectedTerminalId) }] : []),
                    { label: "Find in terminal", hint: formatShortcut("Mod+F"), disabled: isDesktopTab, onSelect: () => setTerminalSearchOpen(true) },
                    { label: "Copy selection", disabled: isDesktopTab, onSelect: () => void copyTerminalSelection() },
                    { label: "Clear scrollback", disabled: isDesktopTab, onSelect: clearTerminalScrollback },
                    { label: macroRecording ? "Stop macro recording" : "Record a macro", disabled: isDesktopTab, onSelect: macroRecording ? stopMacroRecording : startMacroRecording },
                    { label: "Reopen closed tab", hint: formatShortcut("Mod+Shift+T"), disabled: closedTabs.length === 0, onSelect: reopenClosedTerminal },
                    { label: railOpen ? "Hide session details" : "Show session details", onSelect: () => setRailOpen((current) => { writeUiPref("railOpen", current ? "0" : "1"); return !current; }) },
                    { label: "Terminal settings…", onSelect: openSettings },
                  ]}><MoreHorizontal size={16} /></MenuButton></div>
                  </div>
                  {terminalSearchOpen && <div className="terminal-search-bar" role="search"><Search size={14} /><input autoFocus value={terminalSearchQuery} onChange={(event) => updateTerminalSearch(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); closeTerminalSearch(); } if (event.key === "Enter") { event.preventDefault(); findTerminalMatch(event.shiftKey ? "previous" : "next"); } }} placeholder="Find in terminal" aria-label="Find in terminal" /><span>{terminalSearchResult.resultCount > 0 ? `${terminalSearchResult.resultIndex + 1}/${terminalSearchResult.resultCount}` : terminalSearchQuery ? "No match" : "Search"}</span><label><input type="checkbox" checked={terminalSearchCaseSensitive} onChange={(event) => setTerminalSearchCaseSensitive(event.target.checked)} /> Aa</label><button type="button" aria-label="Previous terminal match" title="Previous match" onClick={() => findTerminalMatch("previous")} disabled={!terminalSearchQuery}><ArrowUpFromLine size={13} /></button><button type="button" aria-label="Next terminal match" title="Next match" onClick={() => findTerminalMatch("next")} disabled={!terminalSearchQuery}><ArrowDownToLine size={13} /></button><button type="button" aria-label="Close terminal search" title="Close search" onClick={closeTerminalSearch}><X size={14} /></button></div>}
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
                    {terminalTabs.length === 0 && <div className="terminal-empty">
                      <strong>No terminal open</strong>
                      <div>
                        <button type="button" className="primary-button" onClick={() => startNewTerminal()}><TerminalIcon size={14} /> New terminal <kbd>{formatShortcut(settings.keyboard.newTerminal)}</kbd></button>
                        <button type="button" className="outline-button" onClick={() => setQuickConnect({})}><Network size={14} /> New connection <kbd>{formatShortcut(settings.keyboard.quickConnect)}</kbd></button>
                        {closedTabs.length > 0 && <button type="button" className="outline-button" onClick={reopenClosedTerminal}><RefreshCw size={14} /> Reopen closed tab <kbd>{formatShortcut("Mod+Shift+T")}</kbd></button>}
                      </div>
                    </div>}
                    <div className={`terminal-frame terminal-tabs-frame ${terminalLayout.kind === "split" ? "terminal-frame-has-layout" : "terminal-frame-single"}`}><TerminalLayoutView node={terminalLayout} terminals={terminalTabs} background={terminalTheme.background} broadcastTargets={activeBroadcastTargets} broadcastPaused={broadcastPaused} configuringBroadcast={broadcastOpen} renderPane={renderTerminalPane} onFocus={broadcastEnabled ? setBroadcastFocusId : setActiveTerminalId} onPaneClick={(id) => terminalInstancesRef.current.get(id)?.terminal.focus()} onPaneMenu={(id, x, y) => setTabMenu({ id, x, y, inTerminal: true })} onStartResize={beginSplitResize} onAdjustResize={adjustSplitRatio} onResetResize={resetSplitRatio} /></div>
                    {sftpDockVisible && <SftpDock panelRef={sftpDockRef}>{remoteFiles}</SftpDock>}
                  </div>
                  <div className="terminal-statusbar"><span><span className="status-square" /> {activeTerminal ? terminalStatus : "no terminal"}</span><span>{!activeTerminal ? null : remoteProtocol ? `${remoteProtocol} transport` : "local process"}</span><span>{settings.appearance.fontSize}px</span><span className="terminal-status-spacer" />{remoteProtocol === "telnet" && remoteSessionId && (terminalStatus === "reconnecting" || terminalStatus === "error") && <button type="button" className="terminal-status-action" onClick={() => void reconnectTelnet()}><RefreshCw size={12} /> Reconnect Telnet</button>}{remoteProtocol === "serial" && remoteSessionId && (terminalStatus === "reconnecting" || terminalStatus === "error") && <button type="button" className="terminal-status-action" onClick={() => void reconnectSerial()}><RefreshCw size={12} /> Reconnect serial</button>}<span>v{appVersion}</span></div>
              </section>
              {activeView === "files" && hasSshSession ? (
                remoteFiles
              ) : activeView === "tunnels" && remoteSessionId && remoteProtocol === "ssh" ? (
                <TunnelView tunnels={tunnels} onNewTunnel={() => setTunnelDraft({ kind: "local", terminalId: remoteSessionId })} onNewDynamicForward={() => setTunnelDraft({ kind: "dynamic", terminalId: remoteSessionId })} onNewRemoteForward={() => setTunnelDraft({ kind: "remote", terminalId: remoteSessionId })} onCancelTunnel={cancelTunnel} />
              ) : activeView === "monitor" && sshTerminals.length > 0 ? (
                <RemoteMonitorView terminals={sshTerminals} servers={settings.monitoringServers ?? NO_MONITORING_SERVERS} onServersChange={saveMonitoringServers} currentId={selectedTerminalId} onOpenTerminal={showTerminalTab} />
              ) : activeView === "transfers" ? (
                <TransferManagerView transfers={transfers} onCancelTransfer={cancelTransfer} onRetryTransfer={retryTransfer} />
              ) : activeView === "audit" ? (
                <AuditHistoryView events={auditEvents} onClear={() => void clearAudit()} />
              ) : activeView === "diagnostics" ? (
                <NetworkDiagnosticsView host={networkHost} port={networkPort} timeout={networkTimeout} status={networkStatus} addresses={networkAddresses} result={networkResult} fingerprint={networkFingerprint} error={networkError} scanId={networkScanId} scanStatus={networkScanStatus} scanStart={networkScanStart} scanEnd={networkScanEnd} scanConcurrency={networkScanConcurrency} scanScanned={networkScanScanned} scanTotal={networkScanTotal} scanResults={networkScanResults} diagnosticKind={networkDiagnosticKind} diagnosticStatus={networkDiagnosticStatus} pingResult={networkPingResult} tracerouteResult={networkTracerouteResult} traceMaxHops={networkTraceMaxHops} onHostChange={setNetworkHost} onPortChange={setNetworkPort} onTimeoutChange={setNetworkTimeout} onTraceMaxHopsChange={setNetworkTraceMaxHops} onResolve={resolveNetworkHost} onCheckTcp={checkNetworkTcp} onInspectFingerprint={inspectNetworkHostKey} onPing={startNetworkPing} onTraceroute={startNetworkTraceroute} onCancelDiagnostic={cancelNetworkDiagnostic} onScanStartChange={setNetworkScanStart} onScanEndChange={setNetworkScanEnd} onScanConcurrencyChange={setNetworkScanConcurrency} onStartScan={startNetworkScan} onCancelScan={cancelNetworkScan} />
              ) : activeView === "terminal" ? null : (
                <EmptyProtocolView view={activeView} onAction={() => setQuickConnect({})} />
              )}

            </div>

            {railOpen && <aside className="right-rail">
              <div className="rail-heading"><span>Session brief</span><button aria-label="Close session brief" title="Close" onClick={() => { setRailOpen(false); writeUiPref("railOpen", "0"); }}><X size={15} /></button></div>
                <div className="machine-card">
                <div className="machine-icon"><Server size={18} /></div>
                <div><div className="machine-name">{remoteHost ?? "This computer"}</div><div className="machine-detail">{remoteHost ? (remoteProtocol === "telnet" ? "Telnet · unencrypted" : remoteProtocol === "serial" ? "Serial · device" : remoteProtocol === "rdp" ? "RDP · isolated helper" : remoteProtocol === "vnc" ? "VNC · isolated helper" : "SSH · verified transport") : "Local terminal"}</div></div>
                <span className={`machine-live machine-state-${terminalStatus}`}>{terminalStatus === "connected" ? "LIVE" : terminalStatus.toUpperCase()}</span>
              </div>
              <div className="rail-group"><div className="rail-label">Runtime</div><Metric label="Surface" value={remoteProtocol === "rdp" || remoteProtocol === "vnc" ? "remote desktop" : remoteHost ? "remote shell" : localShellLabel(activeTerminal?.localTarget) ?? "Local shell"} /><Metric label="Renderer" value={remoteProtocol === "rdp" || remoteProtocol === "vnc" ? "RGBA framebuffer" : "xterm-256color"} /><Metric label="Process" value={terminalStatus === "connected" ? "running" : "idle"} /></div>

              <div className="rail-callout"><div className="callout-icon"><Network size={15} /></div><div><strong>{remoteHost && terminalStatus !== "connected" ? `${remoteProtocol?.toUpperCase()} ${terminalStatus}` : remoteProtocol === "telnet" ? "Telnet transport active" : remoteProtocol === "serial" ? "Serial transport active" : remoteProtocol === "rdp" ? "RDP helper active" : remoteProtocol === "vnc" ? "VNC helper active" : remoteHost ? "SSH transport active" : "Connect securely"}</strong><p>{remoteHost && terminalStatus !== "connected" ? "Transport is not connected. Reopen the saved session or use New connection to try again." : remoteProtocol === "telnet" ? "This legacy terminal is unencrypted; use SSH for protected administration." : remoteProtocol === "serial" ? "Serial traffic depends on the connected hardware; MobaRust does not add encryption." : remoteProtocol === "rdp" ? "The remote desktop is isolated behind the native helper boundary; certificate and gateway options remain explicit." : remoteProtocol === "vnc" ? "The VNC framebuffer and input stay in the native helper boundary; legacy VNC transport is not SSH-level encryption." : remoteHost ? "Host-key verification and native PTY negotiation are active for this shell." : "Known-host verification and PTY negotiation are ready for a real SSH connection."}</p><button onClick={() => setQuickConnect({})}>{remoteHost ? "Open another session" : "New connection"} <ExternalLink size={12} /></button></div></div>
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
        ...(IS_TAURI && !isDesktopTab && activeTerminal ? [{ label: activeTerminal.detached ? "Bring terminal back to this window" : "Move terminal to its own window", hint: "", icon: ExternalLink, run: () => toggleDetached(selectedTerminalId) }] : []),
        { label: "Broadcast input", hint: formatShortcut("Mod+Shift+D"), icon: Radio, run: () => { stopBroadcast(); setBroadcastOpen(true); } },
      ]} sessions={savedSessions.map((session) => ({ label: session.name, hint: session.protocol, icon: session.protocol === "LOCAL" ? TerminalIcon : Server, run: () => void connectSavedSession(session, true) }))} onClose={() => setPaletteOpen(false)} onNewTerminal={() => startNewTerminal()} onNewShell={startExplicitShell} onNewWslTerminal={openWslTerminalPicker} onQuickConnect={() => { setQuickConnect({}); setPaletteOpen(false); }} onOpenFiles={openSftpView} onOpenSettings={() => { openSettings(); setPaletteOpen(false); }} onOpenCredentials={() => { setCredentialsOpen(true); setPaletteOpen(false); }} onOpenSnippets={() => { setSnippetsOpen(true); setPaletteOpen(false); }} onOpenMacros={() => { setMacrosOpen(true); setPaletteOpen(false); }} onOpenAudit={() => { setActiveView("audit"); setPaletteOpen(false); }} onToggleSidebar={() => { setSidebarOpen((open) => !open); setPaletteOpen(false); }} onFocusPane={focusPane} onSaveTerminalOutput={() => void saveTerminalOutput()} />}
      {tipsOpen && <TipsDialog onClose={closeTips} onBroadcast={() => { closeTips(); setBroadcastOpen(true); }} />}
      {helpOpen && <HelpModal keyboard={settings.keyboard} onClose={() => setHelpOpen(false)} />}
      {quickConnect && <QuickConnectDialog preset={quickConnect} folders={remoteFolders.map(({ path }) => path)} error={connectionError} onClose={() => { setQuickConnect(null); setConnectionError(null); }} onSubmit={submitConnection} />}
      {tunnelDraft && <TunnelDialog kind={tunnelDraft.kind} onClose={() => setTunnelDraft(null)} onStart={startTunnel} />}
      {wslTerminalOpen && <WslTerminalDialog onClose={() => setWslTerminalOpen(false)} onSelect={startWslTerminal} />}
      {editingSession && <SessionEditor session={editingSession} savedAccent={sessionAccents.get(editingSession.id) ?? "default"} savedRunWithoutAsking={startupPreapproved(editingSession.id, editingSession.startup_command)} onClose={() => setEditingSession(null)} onSave={saveEditedSession} onDuplicate={duplicateSavedSession} />}
      {batchEditorOpen && <SessionBatchEditor sessions={savedSessions} onClose={closeBatchEditor} onSave={applyBatchSessionEdit} />}
      {settingsOpen && <SettingsModal settings={settings} terminalAppearance={terminalAppearance} error={settingsError} portableVaultStatus={portableVaultStatus} onClose={() => setSettingsOpen(false)} onSave={saveSettings} onReset={resetSettings} onExport={exportSettings} onImport={importSettings} onExportDiagnostics={exportDiagnostics} onPortableCreate={createPortableVault} onPortableUnlock={unlockPortableVault} onPortableLock={lockPortableVault} />}
      {credentialsOpen && <CredentialVaultModal portableVaultStatus={portableVaultStatus} onClose={() => setCredentialsOpen(false)} onSave={saveCredential} onDelete={deleteCredential} onPortableSave={savePortableCredential} onPortableDelete={deletePortableCredential} />}
      {editingRemoteFile && <RemoteEditorModal key={`${editingRemoteFile.sessionId}:${editingRemoteFile.document.path}:${editingRemoteFile.document.revision}`} document={editingRemoteFile.document} quitBlocked={remoteEditorQuitBlocked} onClose={closeRemoteEditor} onReload={reloadRemoteTextFile} onSave={saveRemoteTextFile} onSaveAs={saveRemoteTextFileAs} />}
      {snippetsOpen && <SnippetsModal snippets={snippets} onClose={() => setSnippetsOpen(false)} onSave={saveSnippet} onDelete={deleteSnippet} onCopy={copySnippet} />}
      {macrosOpen && <MacrosModal key={recordedMacroDraft?.id ?? "macros"} initialDraft={recordedMacroDraft ?? undefined} macros={macros} terminals={terminalTabs} savedSessions={savedSessions} onClose={() => { setMacrosOpen(false); setRecordedMacroDraft(null); }} onSave={saveMacro} onDelete={deleteMacro} onRun={runMacro} />}
      {treeMenu && <MenuPopup key={treeMenu.kind} label="Session list" items={treeMenuItems(treeMenu)} x={treeMenu.x} y={treeMenu.y} onClose={() => setTreeMenu(null)} />}
      {tabMenu && <div className="tab-context-menu" role="menu" ref={(menu) => { if (menu) { menu.style.left = `${Math.max(8, Math.min(tabMenu.x, window.innerWidth - menu.offsetWidth - 8))}px`; menu.style.top = `${Math.max(8, Math.min(tabMenu.y, window.innerHeight - menu.offsetHeight - 8))}px`; } }} onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setTabMenu(null); } }}>
        {tabMenu.inTerminal && <>
          <button type="button" role="menuitem" autoFocus disabled={!terminalInstancesRef.current.get(tabMenu.id)?.terminal.hasSelection()} onClick={() => { setTabMenu(null); void copyTerminalSelection(); }}>Copy</button>
          <button type="button" role="menuitem" onClick={() => { const id = tabMenu.id; setTabMenu(null); requestTerminalFocus(id); void handleTerminalPaste(id, nativeTerminalIdsRef.current.get(id) ?? null, readClipboardText, settings.general.confirmMultilinePaste); }}>Paste</button>
        </>}
        <button type="button" role="menuitem" autoFocus={!tabMenu.inTerminal} onClick={() => { closeTerminal(tabMenu.id); setTabMenu(null); }}>Close tab <kbd>{formatShortcut(settings.keyboard.closeTab)}</kbd></button>
        <button type="button" role="menuitem" disabled={terminalTabs.length < 2} onClick={() => { closeOtherTerminals(tabMenu.id); setTabMenu(null); }}>Close other tabs</button>
        {IS_TAURI && terminalTabs.some((terminal) => terminal.id === tabMenu.id && terminal.unsaved) && <button type="button" role="menuitem" onClick={() => { const { id } = tabMenu; setTabMenu(null); void saveOpenTab(id); }}>Save this session…</button>}
        <button type="button" role="menuitem" onClick={() => { const id = tabMenu.id; setTabMenu(null); void renameTerminal(id); }}>Rename tab… <kbd>{formatShortcut("Mod+Shift+R")}</kbd></button>
        {IS_TAURI && terminalInstancesRef.current.has(tabMenu.id) && <button type="button" role="menuitem" onClick={() => { const { id } = tabMenu; setTabMenu(null); toggleDetached(id); }}>{terminalTabs.some((terminal) => terminal.id === tabMenu.id && terminal.detached) ? "Bring back to this window" : "Move to its own window"}</button>}
        {IS_TAURI && terminalInstancesRef.current.has(tabMenu.id) && <button type="button" role="menuitem" onClick={() => { const id = tabMenu.id; setTabMenu(null); void saveTerminalOutput(id); }}>Save terminal output…</button>}
        <button type="button" role="menuitem" disabled={terminalTabs[0]?.id === tabMenu.id} onClick={() => { moveTerminal(tabMenu.id, -1); setTabMenu(null); }}>Move tab left <kbd>{formatShortcut("Ctrl+Shift+PageUp")}</kbd></button>
        <button type="button" role="menuitem" disabled={terminalTabs[terminalTabs.length - 1]?.id === tabMenu.id} onClick={() => { moveTerminal(tabMenu.id, 1); setTabMenu(null); }}>Move tab right <kbd>{formatShortcut("Ctrl+Shift+PageDown")}</kbd></button>
        <button type="button" role="menuitem" onClick={() => { reconnectTerminal(tabMenu.id); setTabMenu(null); }}>Reconnect / restart</button>
        {terminalTabs.some((terminal) => terminal.id === tabMenu.id && terminal.remoteProtocol === "ssh" && terminal.remoteSessionId && terminal.reopen?.kind === "ssh") && <button type="button" role="menuitem" onClick={() => { openSharedShell(tabMenu.id); setTabMenu(null); }}>New shell on this connection</button>}
        <button type="button" role="menuitem" disabled={closedTabs.length === 0} onClick={() => { reopenClosedTerminal(); setTabMenu(null); }}>Reopen closed tab <kbd>{formatShortcut("Mod+Shift+T")}</kbd></button>
        <button type="button" role="menuitemcheckbox" aria-checked={restoreTabs} onClick={() => { const next = !restoreTabs; setRestoreTabs(next); writeUiPref("restoreTabs", next ? "1" : "0"); setTabMenu(null); }}>{restoreTabs ? <Check size={13} /> : <span className="menu-check-spacer" />} Restore tabs on next launch</button>
      </div>}
      {groupPickScope && <GroupPicker path={groupPickScope.path} sessions={savedSessions.filter((session) => groupPickScope.ids.includes(session.id))} onClose={() => setGroupPickScope(null)} onOpen={(ids) => { setGroupPickScope(null); void openSessionGroup(groupPickScope.path, ids); }} />}
      {mobaXtermImportOpen && <MobaXtermImportDialog onClose={() => setMobaXtermImportOpen(false)} onImported={(message) => { refreshSavedSessions(); setSessionNotice(message); setConnectionError(null); }} />}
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

function requestFromSavedAuth(auth: SavedAuth): SshConnectRequest["auth"] | null {
  if (auth.kind === "agent") return { method: "agent" };
  if (auth.kind === "agentSocket") return { method: "agentSocket", path: auth.path, requireBinding: auth.requireBinding };
  if (auth.kind === "keyboardInteractivePrompt") return { method: "keyboardInteractivePrompt" };
  if (auth.kind === "password" && auth.credentialRef.trim()) {
    return { method: "password", credentialId: auth.credentialRef };
  }
  if (auth.kind === "keyboardInteractive" && auth.credentialRef.trim()) {
    return { method: "keyboardInteractive", credentialId: auth.credentialRef };
  }
  if (auth.kind === "privateKey" && auth.keyRef.trim()) {
    return { method: "privateKey", path: auth.keyRef, passphraseCredentialId: auth.credentialRef ?? undefined };
  }
  return null;
}

const MAX_SSH_JUMP_HOSTS = 8;

function requestFromSavedSession(session: SavedSession, catalog: SavedSession[], visited = new Set<string>(), remainingHops = MAX_SSH_JUMP_HOSTS): SshConnectRequest | null {
  if (session.protocol !== "SSH" || visited.has(session.id)) return null;
  if ((session.jump_host_profiles?.length ?? 0) > remainingHops || (!session.jump_host_profiles?.length && session.jump_hosts.length > remainingHops)) return null;
  const username = session.username?.trim();
  if (!username || session.port === 0) return null;
  const auth = requestFromSavedAuth(session.auth);
  if (!auth) return null;
  const nextVisited = new Set(visited);
  nextVisited.add(session.id);
  const directJumpHosts = session.jump_host_profiles && session.jump_host_profiles.length > 0
    ? session.jump_host_profiles.map((jump) => {
      const jumpAuth = requestFromSavedAuth(jump.auth);
      if (!jumpAuth || jump.port === 0 || !jump.username.trim() || !jump.host.trim()) return null;
      return {
        host: jump.host,
        port: jump.port,
        username: jump.username,
        auth: jumpAuth,
        knownHostsPath: jump.known_hosts_path ?? undefined,
        pinnedFingerprint: jump.pinned_fingerprint ?? undefined,
        serverAliveInterval: jump.server_alive_interval ?? undefined,
      };
    })
    : undefined;
  let jumpHosts: SshJumpHostRequest[] = [];
  if (directJumpHosts) {
    if (directJumpHosts.some((jump) => jump === null)) return null;
    jumpHosts = directJumpHosts as SshJumpHostRequest[];
  } else {
    for (const alias of session.jump_hosts) {
      if (jumpHosts.length >= remainingHops) return null;
      const resolved = resolveSavedJumpAlias(catalog, alias);
      if (!resolved) return null;
      const jumpRequest = requestFromSavedSession(resolved.session, catalog, nextVisited, remainingHops - jumpHosts.length - 1);
      if (!jumpRequest) return null;
      if (jumpHosts.length + (jumpRequest.jumpHosts?.length ?? 0) >= remainingHops) return null;
      jumpHosts.push(...(jumpRequest.jumpHosts ?? []));
      jumpHosts.push({
        host: jumpRequest.host,
        port: resolved.port ?? jumpRequest.port,
        username: resolved.username ?? jumpRequest.username,
        auth: jumpRequest.auth,
        knownHostsPath: jumpRequest.knownHostsPath,
        pinnedFingerprint: jumpRequest.pinnedFingerprint,
        serverAliveInterval: jumpRequest.serverAliveInterval,
      });
    }
  }
  return {
    host: session.hostname,
    port: session.port,
    username,
    auth,
    knownHostsPath: session.known_hosts_path ?? undefined,
    pinnedFingerprint: session.pinned_fingerprint ?? undefined,
    x11: session.x11_display?.trim() ? { display: session.x11_display, singleConnection: session.x11_single_connection ?? false } : undefined,
    serverAliveInterval: session.server_alive_interval ?? undefined,
    environment: session.environment ?? [],
    startupDirectory: session.startup_directory ?? undefined,
    startupCommand: session.startup_command ?? undefined,
    jumpHosts: jumpHosts.length > 0 ? jumpHosts : undefined,
    cols: 120,
    rows: 32,
  };
}

function toSessionListItem(session: SavedSession): SessionListItem {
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
  const port = session.port && session.port !== 22 ? `:${session.port}` : "";
  return { id: session.id, name: session.name, detail: `${user}${session.hostname}${port}`, type: session.protocol, folder: session.folder ?? "Unfiled", active: false, favorite: session.favorite, tags: session.tags, lastUsedAt: session.last_used_at };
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
    {items.slice(start, end).map((item, index) => <div key={item.key} className="virtual-row" style={{ top: offsets[start + index], height: item.height, paddingLeft: item.depth * 10 }}>{item.node}</div>)}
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

function SessionRow({ id, name, detail, type, active, favorite, accent = "default", onSelect, onEdit, onDelete, onToggleFavorite }: SessionListItem & { accent?: SessionAccent; onSelect: () => void; onEdit?: () => void; onDelete?: () => void; onToggleFavorite: () => void }) {
  const { hue, label } = sessionAccentOptions[accent];
  return <div data-session-id={id} data-local={type === "LOCAL" || undefined} className={`session-row ${active ? "active" : ""}`} style={hue ? { "--session-accent": hue } as CSSProperties : undefined} title={hue ? `${name} · ${detail} · ${label}` : `${name} · ${detail}`}><button className="session-row-main" onClick={onSelect}><span className={`session-icon ${type === "LOCAL" ? "local" : "remote"}`}>{type === "LOCAL" ? <TerminalIcon size={14} /> : <Server size={14} />}</span><span className="session-copy"><strong>{name}</strong><small>{detail}</small></span>{type !== "SSH" && type !== "LOCAL" && <span className="session-type">{type}</span>}</button><div className="session-row-actions">{onEdit && <button className="session-action" onClick={onEdit} aria-label={`Edit ${name}`} title="Edit session"><Pencil size={12} /></button>}{onDelete && <button className="session-action danger" onClick={onDelete} aria-label={`Delete ${name}`} title="Delete session"><Trash2 size={12} /></button>}<button className={`session-favorite ${favorite ? "selected" : ""}`} onClick={onToggleFavorite} aria-label={`${favorite ? "Remove" : "Add"} ${name} ${favorite ? "from" : "to"} favorites`} title={favorite ? "Remove from favorites" : "Add to favorites"}><Star size={13} fill={favorite ? "currentColor" : "none"} /></button></div></div>;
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
    <div className="sftp-dock-divider" role="separator" aria-label="Resize file panel" aria-controls="sftp-dock"
      tabIndex={0} aria-orientation="vertical" aria-valuemin={SFTP_DOCK_MIN} aria-valuemax={SFTP_DOCK_MAX} aria-valuenow={width}
      onPointerDown={(event) => {
        if (event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
        if (bounds?.width) resize((bounds.right - event.clientX) * 100 / bounds.width);
      }}
      onLostPointerCapture={persistWidth}
      onDoubleClick={() => { resize(SFTP_DOCK_DEFAULT); persistWidth(); }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        resize(width + (event.key === "ArrowLeft" ? 4 : -4));
        persistWidth();
      }}
    />
    <div id="sftp-dock" className="sftp-dock" style={{ width: `${width}%` }} ref={panelRef}>{children}</div>
  </>;
}

function RemoteFilesView({ docked, entries, path, status, error, localDropActive, transfers, onSwitchView, onNavigate, onDownload, onUpload, onCreateDirectory, onRename, onDelete, onSetPermissions, onCopyPath, onEdit, onCancelTransfer, onRetryTransfer }: {
  docked: boolean;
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
  onCancelTransfer: (transferId: string) => void;
  onRetryTransfer: (transfer: SshTransferEvent) => void;
}) {
  const [transferProtocol, setTransferProtocol] = useState<TransferProtocol>("sftp");
  const [openEncoding, setOpenEncoding] = useState<RemoteTextDocument["encoding"]>("utf-8");
  const [sort, setSort] = useState<RemoteFileSort>("name");
  const [showHidden, setShowHidden] = useState(!docked);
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
      return first.name.localeCompare(second.name, undefined, { sensitivity: "base", numeric: true });
    }), [entries, showHidden, sort]);
  return <section className={`remote-files${docked ? " remote-files-docked" : ""}`} aria-label="Remote files">
      <div className="remote-files-toolbar">
      <div>{!docked && <span className="eyebrow">SFTP</span>}<strong title={path}>{docked && path === "." ? "Home folder" : path}</strong></div>
      <div className="remote-files-toolbar-actions">
        <button className="outline-button" aria-label={docked ? "Expand files" : "Open terminal"} title={docked ? "Expand files" : "Open terminal"} onClick={onSwitchView}>{docked ? <Maximize2 size={14} /> : <TerminalIcon size={14} />}<span>{docked ? "Expand files" : "Open terminal"}</span></button>
        {!docked && <>
        <label className="transfer-protocol-select">Transport<select aria-label="Transfer transport" value={transferProtocol} onChange={(event) => setTransferProtocol(event.target.value as TransferProtocol)}><option value="sftp">SFTP · recommended</option><option value="scp">SCP · legacy files</option></select></label>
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
    <div className="remote-files-meta"><span>{status === "ready" ? `${visibleEntries.length}${visibleEntries.length === entries.length ? "" : ` of ${entries.length}`} entries` : status === "error" ? "Unable to list directory" : status === "idle" ? "Waiting for SSH connection" : "Loading files"}</span>{!docked && <span className="remote-files-safe"><ShieldCheck size={13} /> Native transport · bounded transfers</span>}</div>
    {localDropActive && <div className="remote-files-drop-zone" role="status"><Upload size={16} /><strong>Drop files or folders to upload with SFTP</strong><span>The destination and overwrite decision will still be confirmed.</span></div>}
    {error && <div className="remote-files-error" role="alert"><CircleX size={14} /><span>{error}</span></div>}
    <div className="remote-files-list">
      <div className="remote-file-row parent"><button className="remote-file-main" aria-label="Parent directory" title="Parent directory" onClick={() => onNavigate(parentPath)} disabled={status !== "ready"}><span className="remote-file-icon"><Folder size={15} /></span><span>..</span><small>parent directory</small></button></div>
      {visibleEntries.map((entry) => <div className={`remote-file-row ${entry.isDirectory ? "directory" : ""}`} key={entry.path}>
        <button className="remote-file-main" onClick={() => entry.isDirectory ? onNavigate(entry.path) : undefined} onDoubleClick={() => entry.isRegular && onEdit(entry, openEncoding)} aria-label={entry.isDirectory ? `Open ${entry.name}` : entry.name} title={entry.isRegular ? `${entry.name} · double-click to edit` : entry.name}>
          <span className="remote-file-icon">{entry.isDirectory ? <Folder size={15} /> : <FileText size={15} />}</span><span>{entry.name}</span><small>{docked ? (entry.isRegular && entry.size != null ? formatBytes(entry.size) : "") : remoteEntryDetails(entry)}</small>
        </button>
        <button className="remote-file-action" onClick={() => onDownload(entry, entry.isDirectory ? "sftp" : transferProtocol)} title={`${entry.isDirectory ? "Download directory" : "Download"} ${entry.name}`} aria-label={`${entry.isDirectory ? "Download directory" : "Download"} ${entry.name}`}><Download size={14} /></button>
        {entry.isRegular && <button className="remote-file-action" onClick={() => onEdit(entry, openEncoding)} title={`Edit ${entry.name} as ${openEncoding}`} aria-label={`Edit ${entry.name}`}><Pencil size={14} /></button>}
        {!docked && <>
        <button className="remote-file-action" onClick={() => onCopyPath(entry)} title={`Copy path for ${entry.name}`} aria-label={`Copy path for ${entry.name}`}><Copy size={14} /></button>
        <button className="remote-file-action" onClick={() => onSetPermissions(entry)} title={`Change permissions for ${entry.name}`} aria-label={`Change permissions for ${entry.name}`}><Settings2 size={14} /></button>
        <button className="remote-file-action" onClick={() => onRename(entry)} title={`Rename ${entry.name}`} aria-label={`Rename ${entry.name}`}><Pencil size={14} /></button>
        <button className="remote-file-action danger" onClick={() => onDelete(entry)} title={`Delete ${entry.name}`} aria-label={`Delete ${entry.name}`}><Trash2 size={14} /></button>
        </>}
      </div>)}
      {status === "ready" && entries.length === 0 && <div className="remote-files-empty">This directory is empty.</div>}
    </div>
    {transfers.length > 0 && <TransferPanel transfers={transfers} onCancelTransfer={onCancelTransfer} onRetryTransfer={onRetryTransfer} />}
    {!docked && <div className="remote-files-note">SFTP is the default and supports bounded recursive transfers. SCP is available for single-file compatibility transfers; directories always use SFTP. Individual files commit from temporary local or remote paths, and cancellation never presents a partial local file as complete.</div>}
  </section>;
}

function RemoteEditorModal({ document, quitBlocked, onClose, onReload, onSave, onSaveAs }: { document: RemoteTextDocument; quitBlocked: boolean; onClose: () => Promise<void>; onReload: (dirty: boolean) => Promise<RemoteTextDocument | null>; onSave: (content: string, encoding: RemoteTextDocument["encoding"]) => Promise<void>; onSaveAs: (path: string, content: string, encoding: RemoteTextDocument["encoding"], overwrite: boolean) => Promise<void> }) {
  const highlightRef = useRef<HTMLPreElement>(null);
  const editorInputRef = useRef<HTMLTextAreaElement>(null);
  const [content, setContent] = useState(document.content);
  const [encoding, setEncoding] = useState<RemoteTextDocument["encoding"]>(document.encoding);
  const [searchQuery, setSearchQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localDraftSaved, setLocalDraftSaved] = useState(false);
  const dirty = content !== document.content || encoding !== document.encoding;
  const editorText = content.replace(/\r\n?/g, "\n");
  const lineCount = editorText.split("\n").length;
  const matchCount = countTextMatches(content, searchQuery, matchCase);
  const language = remoteEditorLanguage(document.path);

  useLayoutEffect(() => {
    const input = editorInputRef.current;
    if (!busy && input?.closest("dialog[open]") && globalThis.document.activeElement === globalThis.document.body) {
      input.focus({ preventScroll: true });
    }
  }, [busy]);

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

  const replaceAll = () => {
    if (!searchQuery) return;
    setContent((current) => replaceTextMatches(current, searchQuery, replacement, matchCase));
    setLocalDraftSaved(false);
  };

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
  };

  return <Modal label={`Edit ${document.path}`} onClose={close}><section className="remote-editor-modal">
    <div className="session-editor-heading"><div><h2>{document.path.split("/").pop()}</h2><p title={document.revision}>{document.path} · {formatBytes(document.size)}</p></div><button type="button" className="icon-button" aria-label="Close remote editor" onClick={close} disabled={busy}><X size={17} /></button></div>
    <div className="remote-editor-toolbar"><div className="remote-editor-search"><input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Find" aria-label="Find in remote file" /><input value={replacement} onChange={(event) => setReplacement(event.target.value)} placeholder="Replace with" aria-label="Replacement text" /><label className="remote-editor-case"><input type="checkbox" aria-label="Match case" checked={matchCase} onChange={(event) => setMatchCase(event.target.checked)} /> Aa</label><button type="button" className="outline-button" onClick={replaceAll} disabled={!searchQuery || matchCount === 0 || busy}>Replace all</button>{searchQuery && <span>{matchCount.toLocaleString()} match{matchCount === 1 ? "" : "es"}</span>}</div><div className="remote-editor-meta"><label>Save encoding<select value={encoding} onChange={(event) => setEncoding(event.target.value as RemoteTextDocument["encoding"])} aria-label="Remote file save encoding" disabled={busy}><option value="utf-8">UTF-8</option><option value="windows-1252">Windows-1252</option></select></label><span>{lineCount.toLocaleString()} lines</span><span className={dirty ? "remote-editor-dirty" : ""}>{dirty ? "Unsaved changes" : "No local changes"}</span></div></div>
    {error && <div className="connect-error remote-editor-error" role="alert"><CircleX size={14} /><span>{error.includes("changed since") ? "The remote file changed after it was opened. Reload it before saving to avoid overwriting someone else’s work." : error.includes("target already exists") ? "That remote target already exists. Choose Replace when using Save as if overwriting is intentional." : error}</span></div>}
    {quitBlocked && <div className="remote-editor-save-warning" role="status"><ShieldCheck size={14} /><span>Close this file before quitting. Save any edits you want to keep.</span></div>}
    {document.backupCleanupFailed && <div className="remote-editor-save-warning" role="status"><ShieldCheck size={14} /><span>{remoteEditorSaveNotice(document.path, true)}</span></div>}
    {localDraftSaved && <div className="workspace-notice remote-editor-draft-saved" role="status"><CheckCircle2 size={14} /><span>UTF-8 draft saved on this computer.</span></div>}
    <div className="remote-editor-code-shell">
      <pre ref={highlightRef} className="remote-editor-highlight" aria-hidden="true" dangerouslySetInnerHTML={{ __html: highlightRemoteCode(editorText, language) }} />
      <textarea ref={editorInputRef} className="remote-editor-textarea" value={editorText} onChange={({ currentTarget: { value } }) => { setContent((current) => applyRemoteEditorInput(current, value, document.content)); setLocalDraftSaved(false); }} onScroll={syncHighlightScroll} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label="Remote file contents" disabled={busy} />
    </div>
    <div className="session-editor-footer"><span className="remote-editor-safety"><ShieldCheck size={13} /> Saving checks for changes made by others</span><div><button type="button" className="outline-button" onClick={close} disabled={busy}>Close</button><button type="button" className="outline-button" onClick={() => void reload()} disabled={busy}>Reload from server</button><button type="button" className="outline-button" onClick={() => void saveDraftLocally()} disabled={busy || !dirty}>Save local draft…</button><button type="button" className="outline-button" onClick={() => void saveAs()} disabled={busy}>{busy ? "Working…" : "Save as"}</button><button type="button" className="primary-button" onClick={() => void save()} disabled={busy || !dirty}>{busy ? "Saving…" : "Save remote file"}</button></div></div>
  </section></Modal>;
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
  return <section className="transfer-panel" aria-label="Transfers"><div className="transfer-panel-heading"><span className="eyebrow">TRANSFER QUEUE</span><span>{transfers.length} retained</span></div>{transfers.length === 0 && <div className="transfer-empty"><ArrowDownToLine size={20} /><strong>No transfers yet</strong><span>Start an upload or download from a connected SSH session. Jobs will appear here across all sessions.</span></div>}{transfers.slice().reverse().map((transfer) => {
    const percent = transfer.totalBytes && transfer.totalBytes > 0 ? Math.min(100, Math.round((transfer.bytesTransferred / transfer.totalBytes) * 100)) : null;
    const active = !["completed", "cancelled", "failed"].includes(transfer.state);
    const retryable = transfer.state === "failed" || transfer.state === "cancelled";
    return <div className="transfer-row" key={transfer.transferId}><div className="transfer-row-icon">{transfer.state === "completed" ? <CheckCircle2 size={15} /> : transfer.state === "failed" ? <CircleX size={15} /> : <LoaderCircle className={active ? "spin" : ""} size={15} />}</div><div className="transfer-row-copy"><strong>{transfer.direction === "download" ? "↓" : "↑"} {transfer.destination.split(/[\\/]/).pop() || transfer.destination}</strong><small>{transfer.protocol.toUpperCase()} · {transfer.state} · {formatBytes(transfer.bytesTransferred)}{transfer.totalBytes ? ` / ${formatBytes(transfer.totalBytes)}` : ""}{percent === null ? "" : ` · ${percent}%`}{transfer.bytesPerSecond ? ` · ${formatBytesPerSecond(transfer.bytesPerSecond)}` : ""}{active && transfer.etaSeconds != null ? ` · ETA ${formatTransferEta(transfer.etaSeconds)}` : ""}</small><small className="transfer-paths" title={`${transfer.source} → ${transfer.destination}`}>{transfer.source} → {transfer.destination}</small>{transfer.error && <small className="transfer-error">{transfer.error}</small>}<div className="transfer-progress"><span style={{ width: `${percent ?? (active ? 8 : 100)}%` }} /></div></div>{active ? <button className="transfer-cancel" onClick={() => onCancelTransfer(transfer.transferId)} aria-label="Cancel transfer" title="Cancel transfer"><CircleX size={14} /></button> : retryable ? <button className="transfer-cancel" onClick={() => onRetryTransfer(transfer)} aria-label="Retry transfer" title="Retry transfer"><RefreshCw size={14} /></button> : null}</div>;
  })}</section>;
}

function TunnelDialog({ kind, onClose, onStart }: { kind: "local" | "remote" | "dynamic"; onClose: () => void; onStart: (request: { bindHost: string; bindPort: number; targetHost?: string; targetPort?: number }) => Promise<void> }) {
  const [bindHost, setBindHost] = useState("127.0.0.1");
  const [bindPort, setBindPort] = useState("0");
  const [targetHost, setTargetHost] = useState("127.0.0.1");
  const [targetPort, setTargetPort] = useState(kind === "remote" ? "3000" : "5432");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = kind === "dynamic" ? "New SOCKS5 proxy" : `New ${kind} forward`;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const listener = parseTunnelPort(bindPort, true);
    const target = kind === "dynamic" ? undefined : parseTunnelPort(targetPort, false);
    if (!bindHost.trim() || listener == null || (kind !== "dynamic" && (!targetHost.trim() || target == null))) {
      setError("Enter a bind host and port 0–65535. A target requires a host and port 1–65535.");
      return;
    }
    setBusy(true); setError(null);
    try { await onStart({ bindHost: bindHost.trim(), bindPort: listener, ...(kind === "dynamic" ? {} : { targetHost: targetHost.trim(), targetPort: target! }) }); }
    catch (failure) { setError(String(failure)); }
    finally { setBusy(false); }
  };
  return <Modal label={title} onClose={() => { if (!busy) onClose(); }}>
    <form className="quick-connect" onSubmit={(event) => void submit(event)}>
      <div className="session-editor-heading"><div><span className="eyebrow">SSH / PORT FORWARDING</span><h2>{title}</h2><p>{kind === "remote" ? "Listen on the SSH server and reach a service from this computer." : kind === "dynamic" ? "Create a local SOCKS5 listener through this SSH session." : "Listen on this computer and reach a service from the SSH server."}</p></div><button type="button" className="icon-button" aria-label="Close tunnel dialog" disabled={busy} onClick={onClose}><X size={17} /></button></div>
      <div className="quick-connect-grid">
        <label>{kind === "remote" ? "Remote" : "Local"} bind host<input data-initial-focus required value={bindHost} onChange={(event) => setBindHost(event.target.value)} /></label>
        <label>Bind port (0 = automatic)<input required inputMode="numeric" value={bindPort} onChange={(event) => setBindPort(event.target.value)} /></label>
        {kind !== "dynamic" && <><label>{kind === "remote" ? "Local" : "Remote"} target host<input required value={targetHost} onChange={(event) => setTargetHost(event.target.value)} /></label><label>Target port<input required inputMode="numeric" value={targetPort} onChange={(event) => setTargetPort(event.target.value)} /></label></>}
      </div>
      <p className="quick-connect-hint">Loopback is the default. Choose a broader bind address only when you intend to expose the listener.</p>
      {error && <p role="alert" className="connection-error">{error}</p>}
      <div className="session-editor-footer"><span>Bound to the selected SSH connection</span><div><button type="button" className="outline-button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="primary-button" disabled={busy}>{busy ? "Starting…" : "Start tunnel"}</button></div></div>
    </form>
  </Modal>;
}

function TunnelView({ tunnels, onNewTunnel, onNewDynamicForward, onNewRemoteForward, onCancelTunnel }: { tunnels: SshTunnelEvent[]; onNewTunnel: () => void; onNewDynamicForward: () => void; onNewRemoteForward: () => void; onCancelTunnel: (tunnelId: string) => void }) {
  return <section className="tunnel-view" aria-label="SSH tunnel manager">
    <div className="tunnel-view-toolbar">
      <div><span className="eyebrow">SSH / PORT FORWARDING</span><strong>Port forwarding</strong><p>Choose the direction explicitly. Listeners stay bounded and every tunnel can be stopped.</p></div>
      <div className="tunnel-view-actions"><button className="outline-button" onClick={onNewDynamicForward}><Network size={14} /> New SOCKS5 proxy</button><button className="outline-button" onClick={onNewRemoteForward}><ArrowUpFromLine size={14} /> New remote forward</button><button className="primary-button" onClick={onNewTunnel}><Plus size={14} /> New local forward</button></div>
    </div>
    <div className="tunnel-view-meta"><span>{tunnels.length} recent tunnel{tunnels.length === 1 ? "" : "s"}</span><span className="remote-files-safe"><ShieldCheck size={13} /> Native direct-tcpip · max 16 clients</span></div>
    {tunnels.length === 0 ? <div className="tunnel-empty"><Network size={19} /><strong>No tunnels yet</strong><span>Create a local, remote, or SOCKS5 tunnel through this SSH session.</span><div className="tunnel-empty-actions"><button className="outline-button" onClick={onNewTunnel}><Plus size={14} /> Create local forward</button><button className="outline-button" onClick={onNewRemoteForward}><ArrowUpFromLine size={14} /> Create remote forward</button><button className="outline-button" onClick={onNewDynamicForward}><Network size={14} /> Create SOCKS5 proxy</button></div></div> : <div className="tunnel-list">{tunnels.slice().reverse().map((tunnel) => {
      const active = !["stopped", "failed"].includes(tunnel.state);
      const stateIcon = tunnel.state === "failed" ? <CircleX size={15} /> : tunnel.state === "stopped" ? <CheckCircle2 size={15} /> : <LoaderCircle className={active ? "spin" : ""} size={15} />;
      const remote = tunnel.kind === "remote";
      const dynamic = tunnel.kind === "dynamic";
      return <article className={`tunnel-row tunnel-${tunnel.state}`} key={tunnel.tunnelId}>
        <div className="tunnel-row-icon">{stateIcon}</div>
        <div className="tunnel-row-copy"><div className="tunnel-endpoints"><strong>{tunnel.localHost}:{tunnel.localPort}</strong><span>{remote ? "⇢" : "→"}</span><strong>{dynamic ? "SOCKS5" : `${tunnel.targetHost}:${tunnel.targetPort}`}</strong></div><small>{remote ? "remote listener → local target" : dynamic ? "local SOCKS5 proxy" : "local listener → remote target"} · {tunnel.state} · {tunnel.connections} connection{tunnel.connections === 1 ? "" : "s"} · {formatBytes(tunnel.bytesForwarded)} forwarded</small>{tunnel.error && <small className="tunnel-error">{tunnel.error}</small>}</div>
        {active && <button className="transfer-cancel" onClick={() => onCancelTunnel(tunnel.tunnelId)} aria-label="Stop tunnel" title="Stop tunnel"><CircleX size={14} /></button>}
      </article>;
    })}</div>}
    <div className="tunnel-view-note">Local forwarding listens only on the bind address you choose. The remote target is resolved from the SSH server, and tunnel output is not interpreted as terminal HTML.</div>
  </section>;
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

type MenuItem = { label: string; hint?: string; disabled?: boolean; onSelect: () => void };

function MenuPopup({ label, items, x, y, trigger, onClose }: { label: string; items: MenuItem[]; x: number; y: number; trigger?: HTMLElement | null; onClose: (refocus: boolean) => void }) {
  return createPortal(<div className="tab-context-menu" role="menu" aria-label={label} ref={(menu) => {
    if (!menu) return;
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
  }}
    onContextMenu={(event) => event.preventDefault()}
    // Keep focus, so pressing an item does not close the menu before the click.
    onMouseDown={(event) => event.preventDefault()}
    onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget) && (!trigger || event.relatedTarget !== trigger)) onClose(false); }}
    onKeyDown={(event) => {
      if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const enabled = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
      const index = enabled.indexOf(document.activeElement as HTMLButtonElement);
      enabled[(index + (event.key === "ArrowDown" ? 1 : enabled.length - 1)) % enabled.length]?.focus();
    }}>
    {items.map((item, index) => <button key={item.label} type="button" role="menuitem" autoFocus={index === items.findIndex((entry) => !entry.disabled)} disabled={item.disabled} onClick={() => { onClose(true); item.onSelect(); }}>{item.label}{item.hint && <kbd>{item.hint}</kbd>}</button>)}
  </div>, document.querySelector(".app-shell") ?? document.body);
}

function MenuButton({ label, items, className, buttonRef, children }: { label: string; items: MenuItem[]; className?: string; buttonRef?: RefObject<HTMLButtonElement | null>; children: ReactNode }) {
  const ownRef = useRef<HTMLButtonElement>(null);
  const ref = buttonRef ?? ownRef;
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={ref} type="button" className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={position !== null} onClick={() => {
      const bounds = ref.current?.getBoundingClientRect();
      setPosition((current) => current || !bounds ? null : { x: bounds.left, y: bounds.bottom + 4 });
    }}>{children}</button>
    {position && <MenuPopup label={label} items={items} {...position} trigger={ref.current} onClose={(refocus) => { setPosition(null); if (refocus) ref.current?.focus(); }} />}
  </>;
}

function EmptyProtocolView({ view, onAction }: { view: "files" | "tunnels" | "monitor"; onAction?: () => void }) {
  const isFiles = view === "files";
  const isMonitor = view === "monitor";
  return <section className="empty-protocol"><div className="empty-protocol-art"><div className="empty-ring ring-one" /><div className="empty-ring ring-two" />{isFiles ? <Folder size={24} /> : isMonitor ? <Gauge size={24} /> : <Network size={24} />}</div><h2>{isFiles ? "Open an SSH session to browse files" : isMonitor ? "Connect an SSH session to inspect it" : "No tunnels are active"}</h2><p>{isFiles ? "Connect to a server and its files appear here and beside the terminal." : isMonitor ? "See load, memory and disk use once you are connected." : "Connect to a server, then forward a port through it."}</p>{onAction && <button className="outline-button" onClick={onAction}><Network size={14} /> New connection</button>}</section>;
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
        <section className="help-section"><span className="settings-section-label">Shortcuts</span><div className="help-shortcut"><span>New connection</span><kbd>{formatShortcut(keyboard.quickConnect)}</kbd></div><div className="help-shortcut"><span>Command palette</span><kbd>{formatShortcut(keyboard.commandPalette)}</kbd></div><div className="help-shortcut"><span>New local terminal</span><kbd>{formatShortcut(keyboard.newTerminal)}</kbd></div><div className="help-shortcut"><span>Close tab</span><kbd>{formatShortcut(keyboard.closeTab)}</kbd></div><div className="help-shortcut"><span>Focus pane</span><kbd>{formatShortcut(keyboard.focusPane)}</kbd></div><div className="help-shortcut"><span>Split right / down</span><kbd>{formatShortcut(keyboard.splitRight)} / {formatShortcut(keyboard.splitDown)}</kbd></div>{fixedShortcuts().map(([label, keys]) => <div className="help-shortcut" key={label}><span>{label}</span><kbd>{keys}</kbd></div>)}{!usesMacShortcuts() && <p>Inside a terminal, plain Ctrl+letter keys go to the shell. Add Shift to use the app shortcut, for example Ctrl Shift N.</p>}<div className="help-shortcut"><span>Emergency broadcast disable</span><kbd>{formatShortcut(keyboard.emergencyBroadcastDisable)} / Esc</kbd></div></section>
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
            : action.label === "New connection" ? onQuickConnect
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
  useEffect(() => document.getElementById(`command-${activeIndex}`)?.scrollIntoView({ block: "nearest" }), [activeIndex]);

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

  return <Modal label="Command palette" onClose={onClose}><section className="command-palette"><div className="palette-search"><Search size={17} /><input data-initial-focus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={handleKeyDown} placeholder="Search commands and sessions" aria-label="Search commands and sessions" aria-controls="command-palette-list" aria-activedescendant={commands[activeIndex] ? `command-${activeIndex}` : undefined} /><kbd>ESC</kbd></div><div className="palette-section-label">Actions</div>{commands.length > 0 ? <div id="command-palette-list" role="listbox" aria-label="Available commands">{commands.map((action, index) => { const ActionIcon = action.icon; return <button key={`${index}:${action.label}`} id={`command-${index}`} type="button" role="option" aria-selected={index === activeIndex} className={`palette-item ${index === activeIndex ? "active" : ""}`} onMouseEnter={() => setActiveIndex(index)} onClick={() => execute(index)}><ActionIcon size={16} /><span>{action.label}</span><kbd>{action.hint}</kbd></button>; })}</div> : <div className="palette-empty">No matching commands</div>}<div className="palette-footer"><span>Navigate <b>↑ ↓</b></span><span>Run <b>↵</b></span><span>Close <b>esc</b></span></div></section></Modal>;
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
    try { await showSavedPassword(credentialId); } catch (reason) { setError(`The password could not be shown: ${String(reason)}`); }
  };

  const remove = async () => {
    const backendLabel = backend === "portable" ? "encrypted vault" : "platform vault";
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
    <div className="session-editor-heading"><div><span className="eyebrow">NATIVE SECURITY</span><h2>Credential vault</h2><p>Save an opaque reference. Stored secrets stay in native storage. Show password displays one in a system dialog.</p></div><button type="button" className="icon-button" aria-label="Close credential vault" onClick={close}><X size={17} /></button></div>
    <div className="credential-modal-body">
      <label>Credential reference<input required data-initial-focus value={credentialId} onChange={(event) => setCredentialId(event.target.value)} placeholder="prod-bastion-password" autoComplete="off" /><small>Letters, numbers, dots, dashes, and underscores only.</small></label>
      <label>Secret<input required type="password" value={secret} onChange={(event) => setSecret(event.target.value)} placeholder="Enter only for this explicit save" autoComplete="new-password" /><small>The field is cleared after the native operation. It is not persisted in app state.</small></label>
      <label>Storage backend<select value={backend} onChange={(event) => setBackend(event.target.value as VaultBackend)}><option value="platform">Platform secure store</option><option value="portable" disabled={!portableReady}>Encrypted vault file{portableReady ? "" : portableVaultStatus?.exists ? " (unlock it in Settings)" : " (turn it on in Settings)"}</option></select></label>
    </div>
    <div className="credential-modal-note"><KeyRound size={14} /><span>{backend === "portable" ? "Saved in the encrypted vault file. Unlock it in Settings before connecting." : "Uses macOS Keychain, Windows Credential Manager, or Linux Secret Service through Rust."} No vault operation runs until you confirm.</span></div>
    {error && <div className="connect-error-inline" role="alert">{error}</div>}
    <BitwardenPanel />
    <div className="session-editor-footer"><button type="button" className="outline-button danger-button" onClick={() => void remove()} disabled={busy || !credentialId.trim() || (backend === "portable" && !portableReady)}><Trash2 size={14} /> Delete reference</button><div><button type="button" className="outline-button" onClick={() => void show()} disabled={busy || !credentialId.trim()}><Eye size={14} /> Show password</button><button type="button" className="outline-button" onClick={close} disabled={busy}>Cancel</button><button type="submit" className="primary-button" disabled={busy || !credentialId.trim() || !secret || (backend === "portable" && !portableReady)}>{busy ? "Saving…" : "Save secret"}</button></div></div>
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
  const [targetIds, setTargetIds] = useState<string[]>(() => terminals.filter((terminal) => terminal.status === "connected" && terminal.remoteProtocol !== "rdp" && terminal.remoteProtocol !== "vnc").map((terminal) => terminal.id));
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

  const readyTerminals = terminals.filter((terminal) => terminal.status === "connected" && terminal.remoteProtocol !== "rdp" && terminal.remoteProtocol !== "vnc");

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
  const ready = new Set(terminals.filter(({ status, remoteProtocol }) => status === "connected" && remoteProtocol !== "rdp" && remoteProtocol !== "vnc").map(({ id }) => id));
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
          <small>{isReady ? (terminal.remoteHost ?? "Local shell") : terminal.remoteProtocol === "rdp" || terminal.remoteProtocol === "vnc" ? "Remote desktop" : terminal.status}</small>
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

function AgentSocketFields({ path, requireBinding, onPath, onRequireBinding }: { path: string; requireBinding: boolean; onPath: (path: string) => void; onRequireBinding: (required: boolean) => void }) {
  const windows = navigator.platform.includes("Win");
  return <>
    <label className="quick-connect-wide">
      {windows ? "Agent pipe" : "Agent socket"}
      <input required spellCheck={false} value={path} onChange={(event) => onPath(event.target.value)} placeholder={windows ? "\\\\.\\pipe\\example-ssh-agent" : "~/.ssh/agent.sock"} />
      <small>Only this agent is used. MobaRust never forwards it to the server.</small>
    </label>
    <label className="quick-connect-wide quick-connect-check-row">
      <input type="checkbox" checked={requireBinding} onChange={(event) => onRequireBinding(event.target.checked)} />
      <span>Require session binding <small>proves the server's identity to the agent, and stops if the agent refuses</small></span>
    </label>
  </>;
}

function SessionEditor({ session, savedAccent, savedRunWithoutAsking, onClose, onSave, onDuplicate }: { session: SavedSession; savedAccent: SessionAccent; savedRunWithoutAsking: boolean; onClose: () => void; onSave: (original: SavedSession, session: SavedSession, accent: SessionAccent, runWithoutAsking: boolean) => Promise<void>; onDuplicate: (session: SavedSession) => Promise<string | null> }) {
  const [name, setName] = useState(session.name);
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
  const nativeRdpClipboardAvailable = session.protocol === "RDP" && supportsNativeRdpClipboard();
  const remoteDesktopClipboardAvailable = session.protocol === "VNC" || nativeRdpClipboardAvailable;
  const supportsStartup = isSsh || isLocal;
  const [desktopDomain, setDesktopDomain] = useState(session.remote_desktop_profile?.domain ?? "");
  const [gatewayEndpoint, setGatewayEndpoint] = useState(session.remote_desktop_profile?.gateway?.endpoint ?? "");
  const [gatewayUsername, setGatewayUsername] = useState(session.remote_desktop_profile?.gateway?.username ?? "");
  const [gatewayCredentialRef, setGatewayCredentialRef] = useState(session.remote_desktop_profile?.gateway?.credential_ref ?? "");
  const [desktopWidth, setDesktopWidth] = useState(String(session.remote_desktop_profile?.width ?? 1280));
  const [desktopHeight, setDesktopHeight] = useState(String(session.remote_desktop_profile?.height ?? 720));
  const [desktopColorDepth, setDesktopColorDepth] = useState(String(session.remote_desktop_profile?.color_depth ?? 32));
  const [desktopClipboardEnabled, setDesktopClipboardEnabled] = useState((session.remote_desktop_profile?.clipboard_enabled ?? false) && remoteDesktopClipboardAvailable);
  const [vncQuality, setVncQuality] = useState<NonNullable<SavedSession["remote_desktop_profile"]>["vnc_quality"]>(session.remote_desktop_profile?.vnc_quality ?? "balanced");
  const [allowInsecureVnc, setAllowInsecureVnc] = useState(session.remote_desktop_profile?.allow_insecure_vnc ?? false);
  const [desktopReconnectEnabled, setDesktopReconnectEnabled] = useState(session.remote_desktop_profile?.reconnect_enabled ?? true);
  const [desktopReconnectAttempts, setDesktopReconnectAttempts] = useState(String(session.remote_desktop_profile?.reconnect_attempts ?? 3));
  const [authKind, setAuthKind] = useState<Exclude<SavedAuth["kind"], "none">>(
    session.auth.kind === "none" ? "agent" : session.auth.kind,
  );
  const [agentPath, setAgentPath] = useState(session.auth.kind === "agentSocket" ? session.auth.path : "");
  const [requireBinding, setRequireBinding] = useState(session.auth.kind !== "agentSocket" || session.auth.requireBinding);
  const [credentialRef, setCredentialRef] = useState(
    session.auth.kind === "password" || session.auth.kind === "keyboardInteractive" || session.auth.kind === "privateKey"
      ? session.auth.credentialRef ?? ""
      : "",
  );
  const [keyRef, setKeyRef] = useState(session.auth.kind === "privateKey" ? session.auth.keyRef : "");
  const [serverAliveInterval, setServerAliveInterval] = useState(session.server_alive_interval?.toString() ?? "");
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
      } else if (authKind === "agentSocket") {
        auth = { kind: "agentSocket", path: agentPath.trim(), requireBinding };
      } else {
        auth = { kind: authKind === "keyboardInteractivePrompt" ? "keyboardInteractivePrompt" : "agent" };
      }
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
      folder: folder.trim() || null,
      tags: normalizedTags,
      favorite,
      startup_directory: startupDirectory.trim() ? startupDirectory : null,
      startup_command: supportsStartup ? startupCommand.trim() || null : session.startup_command,
      notes: notes.trim() || null,
      environment,
      auth,
      remote_desktop_profile: remoteDesktopProfile,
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
    ? authKind === "keyboardInteractivePrompt" ? "Ask each SSH challenge" : authKind === "agent" ? "SSH agent" : authKind === "agentSocket" ? "Specific SSH agent" : authKind === "password" ? "Vault credential reference" : authKind === "keyboardInteractive" ? "Keyboard-interactive vault response" : "Private key reference"
    : session.auth.kind === "keyboardInteractivePrompt" ? "Ask each SSH challenge" : session.auth.kind === "none" ? "No authentication" : session.auth.kind === "agent" || session.auth.kind === "agentSocket" ? "SSH agent" : session.auth.kind === "password" ? "Vault credential reference" : session.auth.kind === "keyboardInteractive" ? "Keyboard-interactive vault response" : "Private key reference";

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
          <label>
            Startup directory <span className="optional">optional</span>
            <input value={startupDirectory} onChange={(event) => setStartupDirectory(event.target.value)} placeholder={isLocal ? "~ (home folder)" : "Home folder"} />
          </label>
          <label>
            Startup command <span className="optional">optional</span>
            <input value={startupCommand} onChange={(event) => setStartupCommand(event.target.value)} placeholder="htop" />
            <small>{runWithoutAsking ? "Runs as soon as this session opens." : "Runs when this session opens, after you confirm it."}</small>
          </label>
          {supportsStartup && <label className="quick-connect-wide quick-connect-check-row">
            <input type="checkbox" checked={runWithoutAsking} disabled={!startupCommand.trim()} onChange={(event) => setRunWithoutAsking(event.target.checked)} />
            <span>Run the startup command without asking <small>on this computer, until the command changes</small></span>
          </label>}
          <label className="quick-connect-wide">
            Notes <span className="optional">optional</span>
            <textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Operational notes" rows={3} />
          </label>
        </div>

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
            {isRemoteDesktop && <label className="quick-connect-wide quick-connect-check-row">
              <input type="checkbox" checked={desktopClipboardEnabled} disabled={!remoteDesktopClipboardAvailable} onChange={(event) => setDesktopClipboardEnabled(event.target.checked)} />
              <span>Enable clipboard redirection <small>{session.protocol === "VNC" ? "opt-in · local Latin-1 helper path" : nativeRdpClipboardAvailable ? "opt-in · native Windows backend" : "Windows only · unavailable in this build"}</small></span>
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
                <option value="agentSocket">A specific SSH agent</option>
                <option value="privateKey">Private key path</option>
                <option value="password">Vault password reference</option>
                <option value="keyboardInteractive">Keyboard-interactive vault response</option>
                <option value="keyboardInteractivePrompt">Keyboard-interactive · ask each challenge</option>
              </select>
            </label>
            {authKind === "agentSocket" && <AgentSocketFields path={agentPath} requireBinding={requireBinding} onPath={setAgentPath} onRequireBinding={setRequireBinding} />}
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
            {(authKind === "password" || authKind === "keyboardInteractive" || authKind === "privateKey") && <div className="quick-connect-wide"><BitwardenPicker onPick={(item) => setCredentialRef(item.credentialId)} /></div>}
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

const shortcutLabels: Array<[keyof AppSettings["keyboard"], string]> = [
  ["newTerminal", "New terminal"],
  ["quickConnect", "New connection"],
  ["commandPalette", "Command palette"],
  ["closeTab", "Close tab"],
  ["nextTab", "Next tab"],
  ["previousTab", "Previous tab"],
  ["splitRight", "Split right"],
  ["splitDown", "Split down"],
  ["focusPane", "Focus pane"],
  ["searchTerminal", "Search terminal"],
  ["toggleSidebar", "Toggle sidebar"],
  ["openMacros", "Open macros"],
  ["emergencyBroadcastDisable", "Disable broadcast"],
];

function SettingsModal({ settings, terminalAppearance, error, portableVaultStatus, onClose, onSave, onReset, onExport, onImport, onExportDiagnostics, onPortableCreate, onPortableUnlock, onPortableLock }: { settings: AppSettings; terminalAppearance: TerminalPreferences; error: string | null; portableVaultStatus: PortableVaultStatus | null; onClose: () => void; onSave: (settings: AppSettings, appearance: TerminalPreferences) => void; onReset: () => void; onExport: () => Promise<void>; onImport: () => Promise<void>; onExportDiagnostics: () => Promise<void>; onPortableCreate: (passphrase: string) => Promise<void>; onPortableUnlock: (passphrase: string) => Promise<void>; onPortableLock: () => Promise<void> }) {
  const [theme, setTheme] = useState(settings.general.theme);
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
      monitoringServers: settings.monitoringServers,
    }, appearance);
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
            {shortcutLabels.map(([action, label]) => <label key={action}>{label}<input value={shortcutToText(keyboard[action])} onChange={(event) => setKeyboard((current) => ({ ...current, [action]: shortcutFromText(event.target.value) }))} placeholder={shortcutToText(defaultSettings.keyboard[action])} spellCheck={false} />{action === "emergencyBroadcastDisable" && <small>Escape always stops a broadcast too.</small>}</label>)}
          </div>
          <small className="settings-section-note">Join keys with +, for example {shortcutToText("Mod+Shift+P")}. You can use {usesMacShortcuts() ? "Cmd, " : ""}Ctrl, Alt, Shift, letters, Tab and the arrow keys (ArrowUp, ArrowLeft…). Two actions cannot share the same keys.{usesMacShortcuts() ? " Changing tabs uses Ctrl+Tab here because Cmd+Tab switches apps on a Mac." : ""}</small>
        </div>

        <div className="settings-section">
          <span className="settings-section-label">General & appearance</span>
          <div className="settings-grid">
            <label>Theme<select value={theme} onChange={(event) => setTheme(event.target.value as AppSettings["general"]["theme"])}><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></select></label>
            <label>Font size<input type="number" min="8" max="32" value={fontSize} onChange={(event) => setFontSize(event.target.value)} /><small>8–32 px.</small></label>
            <label>Terminal font<select value={appearance.font} onChange={(event) => setAppearance((current) => ({ ...current, font: event.target.value as TerminalAppearance["font"] }))}>{Object.entries(terminalFonts).map(([id, font]) => <option key={id} value={id}>{font.label}</option>)}</select></label>
            <label>Terminal palette<select value={appearance.palette} onChange={(event) => setAppearance((current) => ({ ...current, palette: event.target.value as TerminalAppearance["palette"] }))}>{Object.entries(terminalPaletteLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
            <label>Scrollback lines<input type="number" min="100" max="100000" value={scrollbackLines} onChange={(event) => setScrollbackLines(event.target.value)} /><small>100–100,000 lines.</small></label>
            <label className="settings-check"><input type="checkbox" checked={cursorBlink} onChange={(event) => setCursorBlink(event.target.checked)} /> Cursor blink</label>
            <label className="settings-check"><input type="checkbox" checked={copyOnSelect} onChange={(event) => setCopyOnSelect(event.target.checked)} /> Copy on select</label>
            <label className="settings-check"><input type="checkbox" checked={appearance.rightClickPaste} onChange={(event) => setAppearance((current) => ({ ...current, rightClickPaste: event.target.checked }))} /> Right-click paste</label>
            <label className="settings-check"><input type="checkbox" checked={confirmMultilinePaste} onChange={(event) => setConfirmMultilinePaste(event.target.checked)} /> Confirm multiline paste</label>
          </div>
          <small className="settings-section-note">With copy on select off, selecting text leaves the clipboard alone. Right-click paste then copies the selection if there is one, and pastes otherwise.</small>
        </div>

        <div className="settings-section">
          <span className="settings-section-label">SSH resilience</span>
          <div className="settings-grid">
            <label className="settings-check"><input type="checkbox" checked={reconnectEnabled} onChange={(event) => setReconnectEnabled(event.target.checked)} /> Enable bounded reconnect</label>
            <label>Reconnect attempts<input type="number" min="0" max="10" value={reconnectAttempts} onChange={(event) => setReconnectAttempts(event.target.value)} /><small>0–10 attempts.</small></label>
            <label>Connect timeout ms<input type="number" min="100" max="60000" value={connectTimeoutMs} onChange={(event) => setConnectTimeoutMs(event.target.value)} /></label>
          </div>
        </div>

        <div className="settings-section">
          <span className="settings-section-label">Network diagnostics</span>
          <div className="settings-grid">
            <label>Default timeout ms<input type="number" min="50" max="60000" value={diagnosticTimeoutMs} onChange={(event) => setDiagnosticTimeoutMs(event.target.value)} /></label>
            <label>Default scan concurrency<input type="number" min="1" max="128" value={scanConcurrency} onChange={(event) => setScanConcurrency(event.target.value)} /><small>1–128 bounded checks.</small></label>
          </div>
        </div>

        <div className="settings-section">
          <span className="settings-section-label">Encrypted password vault</span>
          <div className="settings-grid settings-vault-grid">
            <div className="settings-vault-status"><strong>{!portableVaultStatus ? "Unavailable" : portableVaultStatus.unlocked ? "Unlocked" : portableVaultStatus.exists ? "Locked" : "Off"}</strong><small>{!portableVaultStatus ? "Open the desktop app to use the vault." : portableVaultStatus.exists ? `File: ${portableVaultStatus.path}` : "Keep passwords in one encrypted file that you can copy to another computer, instead of this computer's own password store. Choose a passphrase to turn it on."}</small></div>
            {portableVaultStatus && !portableVaultStatus.unlocked && <label>{portableVaultStatus.exists ? "Passphrase" : "New passphrase"}<input type="password" value={portablePassphrase} onChange={(event) => setPortablePassphrase(event.target.value)} autoComplete="new-password" /><small>{portableVaultStatus.exists ? "Needed after each start. MobaRust does not save it." : "MobaRust does not save it and cannot recover it."}</small></label>}
            <div className="settings-vault-actions">{portableVaultStatus?.unlocked ? <button type="button" className="outline-button danger-button" onClick={() => void onPortableLock()} disabled={portableBusy}>Lock vault</button> : portableVaultStatus && <button type="button" className="outline-button" onClick={() => void runPortableAction(portableVaultStatus.exists ? onPortableUnlock : onPortableCreate)} disabled={portableBusy || !portablePassphrase}>{portableVaultStatus.exists ? "Unlock" : "Turn on encrypted vault"}</button>}</div>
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

const DEFAULT_PORTS = { ssh: "22", telnet: "23", rdp: "3389", vnc: "5900", serial: "0" };

function QuickConnectBox({ onConnect }: { onConnect: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return <form className="quick-connect-box" onSubmit={(event) => {
    event.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    void onConnect(text).then((used) => { if (used) setText(""); }).finally(() => setBusy(false));
  }}>
    {busy ? <LoaderCircle className="spin" size={14} /> : <Network size={14} />}
    <input value={text} readOnly={busy} onChange={(event) => setText(event.target.value)} aria-label="Connect to user@host" placeholder="user@host, then Enter" title="Connect without saving. Also accepts host:port, telnet://, rdp:// and vnc:// addresses." autoComplete="off" autoCapitalize="off" spellCheck={false} />
  </form>;
}

function QuickConnectDialog({ preset, folders, error, onClose, onSubmit }: { preset: QuickConnectPreset; folders: string[]; error: string | null; onClose: () => void; onSubmit: (target: ConnectionTarget, save: SaveAs | undefined, connect: boolean) => void }) {
  const [name, setName] = useState("");
  const [folder, setFolder] = useState(preset.folder ?? "");
  const saveOnlyRef = useRef(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [host, setHost] = useState(preset.target?.host ?? "");
  const [port, setPort] = useState(String(preset.target?.port ?? 22));
  const [username, setUsername] = useState(preset.target?.username ?? "");
  const [protocol, setProtocol] = useState<"ssh" | "telnet" | "serial" | DesktopProtocol>(preset.target?.protocol ?? "ssh");
  const [method, setMethod] = useState<SshAuthRequest["method"]>(() => (["agent", "privateKey"] as const).find((value) => value === readUiPref("sshAuthMethod")) ?? "keyboardInteractivePrompt");
  const [keyPath, setKeyPath] = useState("");
  const [agentPath, setAgentPath] = useState("");
  const [requireBinding, setRequireBinding] = useState(true);
  const [passphraseCredentialId, setPassphraseCredentialId] = useState("");
  const [credentialId, setCredentialId] = useState("");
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
  const nativeRdpClipboardAvailable = supportsNativeRdpClipboard();

  /** The host field also takes user@host:port and full addresses, and fills in the rest. */
  const readHost = () => {
    if (protocol === "serial" || !/[@:]/.test(host)) return false;
    try {
      const target = parseQuickConnectUri(host, protocol);
      if (target.host === host.trim()) return false;
      setProtocol(target.protocol);
      setHost(target.host);
      if (target.username) setUsername(target.username);
      if (target.protocol !== protocol || String(target.port) !== DEFAULT_PORTS[target.protocol]) setPort(String(target.port));
      setValidationError(null);
    } catch (parseError) {
      setValidationError(parseError instanceof Error ? parseError.message : "The address could not be read.");
    }
    return true;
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

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const connect = !saveOnlyRef.current;
    const send = (target: ConnectionTarget) => onSubmit(target, name.trim() ? { name: name.trim(), folder: folder.trim() || undefined } : undefined, connect);
    const targetError = experimentalDesktopTargetError(protocol, host, allowInsecureVnc);
    if (targetError) {
      setValidationError(targetError);
      return;
    }
    setValidationError(null);
    if (protocol === "telnet") {
      send({ kind: "telnet", request: {
        host: host.trim(),
        port: Number(port),
        terminal: terminal.trim(),
        encoding,
        columns: 120,
        rows: 32,
      } });
      return;
    }
    if (protocol === "serial") {
      send({ kind: "serial", request: {
        device: serialDevice.trim(),
        baudRate: Number(baudRate),
        dataBits,
        stopBits,
        parity,
        flowControl,
        lineEnding,
      } });
      return;
    }
    if (protocol === "rdp" || protocol === "vnc") {
      const parsedReconnectAttempts = Number(desktopReconnectAttempts);
      if (!Number.isInteger(parsedReconnectAttempts) || parsedReconnectAttempts < 0 || parsedReconnectAttempts > 10) {
        setValidationError("Reconnect attempts must be between 0 and 10.");
        return;
      }
      send({ kind: "desktop", request: {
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
        clipboardEnabled: desktopClipboardEnabled && (protocol === "vnc" || nativeRdpClipboardAvailable),
        vncQuality,
        allowInsecureVnc: protocol === "vnc" && allowInsecureVnc,
        reconnectEnabled: desktopReconnectEnabled,
        reconnectAttempts: parsedReconnectAttempts,
      } });
      return;
    }
    const auth = method === "keyboardInteractivePrompt"
      ? { method: "keyboardInteractivePrompt" as const }
      : method === "agent"
      ? { method: "agent" as const }
      : method === "agentSocket"
      ? { method: "agentSocket" as const, path: agentPath.trim(), requireBinding }
      : method === "privateKey"
        ? { method: "privateKey" as const, path: keyPath, passphraseCredentialId: passphraseCredentialId.trim() || undefined }
        : method === "keyboardInteractive"
          ? { method: "keyboardInteractive" as const, credentialId }
        : { method: "password" as const, credentialId };
    writeUiPref("sshAuthMethod", method);
    const parsedJumpPort = Number(jumpPort);
    const parsedServerAliveInterval = serverAliveInterval.trim() ? Number(serverAliveInterval) : undefined;
    if (parsedServerAliveInterval !== undefined && (!Number.isInteger(parsedServerAliveInterval) || parsedServerAliveInterval < 0 || parsedServerAliveInterval > MAX_SERVER_ALIVE_INTERVAL_SECONDS)) {
      setValidationError(`The keepalive interval must be a whole number between 0 and ${MAX_SERVER_ALIVE_INTERVAL_SECONDS} seconds.`);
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
    send({ kind: "ssh", request: {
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
    } });
  };

  return (
    <Modal label="New connection" onClose={onClose}>
      <form className="quick-connect quick-connect-form" onSubmit={submit}>
        <div className="quick-connect-heading">
          <h2>New connection</h2>
          <button type="button" className="icon-button" aria-label="Close new connection" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="quick-connect-form-body">
          <div className="quick-connect-grid">
            <label className="quick-connect-wide">
              <span>Name <span className="optional">optional</span></span>
              <input value={name} data-initial-focus={preset.folder ? true : undefined} onChange={(event) => setName(event.target.value)} placeholder="Leave empty to connect without saving" autoComplete="off" />
            </label>
            {(name.trim() || preset.folder) && <label className="quick-connect-wide">
              <span>Folder <span className="optional">optional</span></span>
              <input value={folder} list="quick-connect-folders" onChange={(event) => setFolder(event.target.value)} placeholder="Remote sessions" autoComplete="off" />
              <datalist id="quick-connect-folders">{folders.map((path) => <option key={path} value={path} />)}</datalist>
            </label>}
            <label className="quick-connect-wide">
              Protocol
              <select
                value={protocol}
                onChange={(event) => {
                  const next = event.target.value as "ssh" | "telnet" | "serial" | DesktopProtocol;
                  setProtocol(next);
                  setAllowInsecureVnc(false);
                  setPort(DEFAULT_PORTS[next]);
                  setValidationError(null);
                }}
              >
                <option value="ssh">SSH</option>
                <option value="telnet">Telnet · unencrypted</option>
                <option value="rdp">RDP · experimental</option>
                <option value="vnc">VNC · experimental</option>
                <option value="serial">Serial device</option>
              </select>
            </label>

            {protocol === "serial" ? (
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
                  <input required data-initial-focus autoComplete="off" autoCapitalize="off" spellCheck={false} value={host} onChange={(event) => setHost(event.target.value)} onBlur={readHost} onKeyDown={(event) => {
                    // The first Enter fills in the fields; the next one connects.
                    if (event.key === "Enter" && !event.nativeEvent.isComposing && readHost()) event.preventDefault();
                  }} placeholder="bastion.example.com" />
                  <small>A name or IP address. You can also enter user@host:port or an address such as telnet://host.</small>
                  {protocol === "rdp" ? <small>RDP accepts a hostname or IP through native certificate validation; untrusted certificates fail closed. Real-server interoperability remains experimental.</small> : protocol === "vnc" ? <small>{allowInsecureVnc ? "Unencrypted TCP is explicitly enabled for this target; prefer an SSH tunnel or TLS-capable VNC server." : "Safe default: use 127.0.0.1 or ::1, including a local SSH-tunnel endpoint. Remote targets stay blocked until you opt in."}</small> : null}
                </label>
                <label>
                  Port
                  <input required inputMode="numeric" pattern="[0-9]+" value={port} onChange={(event) => setPort(event.target.value)} />
                </label>

                {protocol === "ssh" ? (
                  <>
                    <label className="quick-connect-wide">
                      Username
                      <input required value={username} onChange={(event) => setUsername(event.target.value)} placeholder="ops" />
                    </label>
                    <label className="quick-connect-wide">
                      Authentication
                      <select value={method} onChange={(event) => setMethod(event.target.value as SshAuthRequest["method"])}>
                        <option value="keyboardInteractivePrompt">Password or one-time code</option>
                        <option value="privateKey">Private key file</option>
                        <option value="agent">SSH agent</option>
                        <option value="agentSocket">A specific SSH agent</option>
                        <option value="password">Password saved in the vault</option>
                        <option value="keyboardInteractive">One-time response saved in the vault</option>
                      </select>
                    </label>
                    {method === "agentSocket" ? <AgentSocketFields path={agentPath} requireBinding={requireBinding} onPath={setAgentPath} onRequireBinding={setRequireBinding} /> : method === "privateKey" ? (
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
                      </>
                    ) : method === "password" || method === "keyboardInteractive" ? (
                      <>
                      <label className="quick-connect-wide">
                        {method === "keyboardInteractive" ? "Keyboard-interactive response reference" : "Credential reference"}
                        <input required value={credentialId} onChange={(event) => setCredentialId(event.target.value)} placeholder="prod-bastion-password" />
                        <small>{method === "keyboardInteractive" ? "The native layer answers non-echo prompts with this vault secret; echo prompts are refused." : "Only an opaque vault reference crosses IPC, never the password."}</small>
                      </label>
                      <div className="quick-connect-wide"><BitwardenPicker onPick={(item) => { setCredentialId(item.credentialId); if (!username.trim() && item.username) setUsername(item.username); }} /></div>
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
                    {(protocol === "rdp" || protocol === "vnc") && <label className="quick-connect-wide quick-connect-check-row">
                      <input type="checkbox" checked={desktopClipboardEnabled} disabled={protocol === "rdp" && !nativeRdpClipboardAvailable} onChange={(event) => setDesktopClipboardEnabled(event.target.checked)} />
                      <span>Enable clipboard redirection <small>{protocol === "vnc" ? "opt-in · local Latin-1 helper path" : nativeRdpClipboardAvailable ? "opt-in · native Windows backend" : "Windows only · unavailable in this build"}</small></span>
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
            {protocol === "ssh"
              ? "New servers ask for your approval first."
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
            {name.trim() && <button type="button" className="outline-button" onClick={(event) => {
              saveOnlyRef.current = true;
              event.currentTarget.form?.requestSubmit();
              saveOnlyRef.current = false;
            }}>Save only</button>}
            <button className="primary-button" type="submit">
              <Network size={14} />
              {name.trim() ? "Save and connect" : `Connect ${protocol === "ssh" ? "SSH" : protocol === "telnet" ? "Telnet" : protocol === "rdp" ? "RDP" : protocol === "vnc" ? "VNC" : "Serial"}`}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

export default App;
