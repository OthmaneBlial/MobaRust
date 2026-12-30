import type { DesktopOptions } from "./desktop-session";
import type { WebOptions } from "./web-session";
import type { HighlightSet } from "./terminal-highlight";
import type { ConnectionTarget, DesktopProtocol, FtpConnectRequest, RemoteDesktopConnectRequest, SerialConnectRequest, SshConnectRequest, TelnetConnectRequest } from "./connection-requests";
import { t } from "./i18n.ts";

export type TerminalStatus = "starting" | "connected" | "reconnecting" | "closed" | "error";

/** The size of the separate window a terminal is shown in. */
export type DetachedSize = { cols: number; rows: number };

/** The names of shells as `terminal.rs` knows them. */
export const LOCAL_SHELLS = ["default", "powershell", "cmd", "bash", "zsh", "fish", "pwsh", "nushell", "git-bash", "msys2", "cygwin"] as const;

export type LocalShell = (typeof LOCAL_SHELLS)[number];

export type LocalShellChoice = Exclude<LocalShell, "default">;

export type LocalTerminalTarget =
  | { type: "default"; shell?: LocalShell; cwd?: string; environment?: Array<[string, string]>; startupCommand?: string }
  | { type: "wsl"; distribution: string; cwd?: string; environment?: Array<[string, string]>; startupCommand?: string };

export function localShellLabel(target: LocalTerminalTarget | undefined): string | null {
  if (target?.type === "wsl") return "WSL";
  const shell = target?.shell;
  if (!shell || shell === "default") return null;
  const names: Partial<Record<LocalShell, string>> = { powershell: "PowerShell", pwsh: "PowerShell 7", nushell: "Nushell", "git-bash": "Git Bash", msys2: "MSYS2", cygwin: "Cygwin" };
  return names[shell] ?? shell;
}

export type ReopenSpec = { kind: "ssh"; request: SshConnectRequest; label: string; origin?: TerminalOrigin } | { kind: "ftp"; request: FtpConnectRequest; label: string; savedId?: string } | { kind: "web"; request: WebOptions; label: string; savedId?: string } | { kind: "desktop"; request: RemoteDesktopConnectRequest; options: DesktopOptions; label: string; savedId?: string } | { kind: "telnet"; request: TelnetConnectRequest; label: string; profileId?: string } | { kind: "serial"; request: SerialConnectRequest; label: string; profileId?: string } | { kind: "local"; target: LocalTerminalTarget; label: string; savedId?: string };

export type TerminalOrigin = { hue?: string; savedId?: string; /** The tab this connection takes over. */ replaces?: string };

/** The ended or waiting tab of the same saved session, which a new connection takes over. The one on screen comes first. */
export function droppedTab(tabs: WorkspaceTerminal[], savedId: string | null | undefined, selectedId?: string): WorkspaceTerminal | undefined {
  const ended = tabs.filter((tab) => savedId && (tab.savedId ?? tab.profileId) === savedId && (tab.remoteProtocol || tab.cold) && (tab.status === "closed" || tab.status === "error"));
  return ended.find(({ id }) => id === selectedId) ?? ended[0];
}

/** What opens the session of a tab again. */
export function reopenOf({ reopen, remoteProtocol, localTarget, label, savedId }: WorkspaceTerminal): ReopenSpec | undefined {
  return reopen ?? (remoteProtocol ? undefined : { kind: "local", target: localTarget, label, savedId });
}

export type WorkspaceTerminal = {
  id: string;
  instanceKey: number;
  label: string;
  remoteSessionId: string | null;
  remoteProtocol: "ssh" | "mosh" | "telnet" | "serial" | "ftp" | "web" | DesktopProtocol | null;
  localTarget: LocalTerminalTarget;
  remoteHost: string | null;
  status: TerminalStatus;
  reopen?: ReopenSpec;
  hue?: string;
  savedId?: string;
  profileId?: string;
  detached?: DetachedSize;
  /** Set while an RDP/VNC session is shown in its own window. */
  detachedDesktop?: { sessionId: string };
  // Chosen in the tab menu; wins over the saved session and the settings.
  highlight?: HighlightSet;
  // How to save this connection, while it is not a saved session.
  unsaved?: ConnectionTarget;
  // Set when the user renamed the tab, so shell titles stop overwriting it.
  pinnedLabel?: boolean;
  /** Stays at the left and does not close with the other tabs. */
  pinned?: boolean;
  /** A name of `sessionAccentOptions`, chosen for this tab alone. */
  color?: string;
  /** Waits until the user connects it. */
  cold?: boolean;
  /** The user asked to connect it again, and that is not done yet. */
  connectingAgain?: boolean;
};

/** True when a terminal or remote desktop tab is shown in its own window. */
export function isDetachedTab(tab: WorkspaceTerminal): boolean {
  return Boolean(tab.detached || tab.detachedDesktop);
}

/** Remote desktops, web pages and FTP sessions have no text to type into. */
export function hasTerminal(protocol: WorkspaceTerminal["remoteProtocol"]): boolean {
  return protocol !== "rdp" && protocol !== "vnc" && protocol !== "ftp" && protocol !== "web";
}

/** The part of the native side that runs a terminal: the start of its commands and events. */
export function nativeTerminal(protocol: WorkspaceTerminal["remoteProtocol"]): "ssh" | "telnet" | "serial" | "terminal" {
  return protocol === "ssh" || protocol === "telnet" || protocol === "serial" ? protocol : "terminal";
}

/** The name of the connection. The tab may show the title that the shell sets instead. */
export function connectionName({ pinnedLabel, label, reopen, remoteHost, localTarget }: WorkspaceTerminal): string {
  // The label of a Telnet or serial tab only adds the protocol to the host.
  const name = reopen?.kind === "telnet" || reopen?.kind === "serial" ? undefined : reopen?.label;
  return pinnedLabel ? label : name ?? remoteHost ?? localShellLabel(localTarget) ?? t("local shell");
}

let terminalInstanceCounter = 0;

export function createWorkspaceTerminal(config: Partial<Omit<WorkspaceTerminal, "id" | "instanceKey" | "status">> = {}): WorkspaceTerminal {
  terminalInstanceCounter += 1;
  return {
    id: crypto.randomUUID(),
    instanceKey: terminalInstanceCounter,
    label: t("local shell"),
    remoteSessionId: null,
    remoteProtocol: null,
    localTarget: { type: "default" },
    remoteHost: null,
    status: "starting",
    ...config,
  };
}
