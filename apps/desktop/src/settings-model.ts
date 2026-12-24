import type { AgentSettings } from "./agents";
import type { UpdateSettings } from "./updates";
import type { SavedTunnel } from "./forwards.ts";
import { invoke } from "@tauri-apps/api/core";
import type { SavedLogin } from "./saved-logins";
import type { MonitoringServer } from "./MonitoringServers";
import type { Highlighting } from "./terminal-highlight";
import type { OwnColorScheme } from "./color-schemes";
import type { Language } from "./languages";
import type { FolderMarks } from "./marks";
import type { Workspace } from "./workspaces";
import type { TerminalAppearance, ThemePreference } from "./theme";

export type AppSettings = {
  general: {
    theme: ThemePreference;
    confirmMultilinePaste: boolean;
    /** Left out of the file while it is off. */
    closeWithoutAsking?: boolean;
  };
  appearance: {
    fontSize: number;
    /** In percent; left out of the file for 100. */
    interfaceSize?: number;
  };
  terminal: {
    scrollbackLines: number;
    cursorBlink: boolean;
    copyOnSelect: boolean;
    /** Left out of the file while it is off. */
    remoteCopy?: boolean;
    middleClickPaste?: boolean;
    ctrlCopyPaste?: boolean;
    /** A `LocalShell`, or `wsl:` and a distribution. Left out for the shell of the system. */
    defaultShell?: string;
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
    searchSessions: string;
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
  tunnels?: SavedTunnel[];
  agents?: AgentSettings;
  updates?: UpdateSettings;
  savedLogins?: SavedLogin[];
  logging: LoggingSettings;
  files: FileSettings;
  highlight: Highlighting;
  /** Left out of the file while there are none. */
  colorSchemes?: OwnColorScheme[];
  folderMarks?: FolderMarks;
  workspaces?: Workspace[];
};

export type FileSettings = {
  /** `null` is the Downloads folder of the computer. */
  downloadFolder: string | null;
  askDownloadFolder: boolean;
  conflict: "ask" | "overwrite" | "skip" | "rename" | "newer";
  verify: boolean;
  keepAttributes: boolean;
  /** The program or command that opens server files. `null` is a usual one. */
  editor: string | null;
  ownEditorFirst: boolean;
  /** Files beside the terminal of a new session. `null` keeps the last choice. */
  panel: "always" | "never" | null;
};

export type LogFormat = "text" | "raw" | "html";

export type LoggingSettings = {
  enabled: boolean;
  format: LogFormat;
  timestamps: "none" | "local" | "utc";
  fileName: string;
  folder: string | null;
  append: boolean;
  header: boolean;
  rotateMb: number;
  totalMb: number;
};

export type PortableVaultStatus = {
  unlocked: boolean;
  exists: boolean;
  path: string;
};

export type TerminalPreferences = TerminalAppearance & { rightClickPaste: boolean; language: Language };

export const defaultSettings: AppSettings = {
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
    searchSessions: "Mod+Shift+S",
    toggleSidebar: "Mod+Shift+B",
    openMacros: "Mod+Shift+M",
    emergencyBroadcastDisable: "Escape",
  },
  ssh: { reconnectEnabled: true, reconnectAttempts: 3, connectTimeoutMs: 12000 },
  network: { diagnosticTimeoutMs: 1500, scanConcurrency: 32 },
  logging: { enabled: false, format: "text", timestamps: "none", fileName: "{folder}/{session}_{date}_{time}", folder: null, append: false, header: true, rotateMb: 100, totalMb: 0 },
  files: { downloadFolder: null, askDownloadFolder: true, conflict: "ask", verify: true, keepAttributes: true, editor: null, ownEditorFirst: false, panel: null },
  highlight: { set: "off", rules: "" },
};

/** Runs a native settings command. Sections that still have their defaults are left out of its answer. */
export async function settingsCommand(command: "settings_get" | "settings_save" | "settings_reset" | "settings_import", args?: Record<string, unknown>): Promise<AppSettings> {
  const next = await invoke<Partial<AppSettings>>(command, args);
  return {
    ...defaultSettings,
    ...next,
    keyboard: { ...defaultSettings.keyboard, ...next.keyboard },
  };
}
