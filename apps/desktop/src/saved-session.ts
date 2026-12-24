import type { DesktopOptions } from "./desktop-session";
import type { Environment } from "./marks";
import type { LogFormat } from "./settings-model";
import type { SignInStep } from "./sign-in";
import type { SshOptions } from "./ssh-options";
import type { HighlightSet } from "./terminal-highlight";
import type { WebOptions } from "./web-session";

export type SavedSession = {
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
    local_echo?: boolean;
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
  options?: SessionOptions;
};

/** Choices one session makes for itself; a missing field follows the settings. */
export type SessionOptions = {
  log?: boolean | null;
  log_format?: LogFormat | null;
  highlight?: HighlightSet | null;
  color_scheme?: string | null;
  ssh?: SshOptions;
  sign_in?: SignInStep[];
  ftp?: FtpOptions;
  desktop?: DesktopOptions;
  web?: WebOptions;
  /** Follows the folder when it is left out. */
  environment?: Environment;
  icon?: string;
};

export type FtpOptions = { security: "none" | "explicit" | "implicit"; /** SHA-256 of the certificate the user trusted. */ trusted_certificate?: string };

export type SavedAuth =
  | { kind: "none" }
  | { kind: "agent" }
  | { kind: "agentSocket"; path: string; requireBinding: boolean }
  | { kind: "password"; credentialRef: string }
  | { kind: "privateKey"; keyRef: string; credentialRef?: string | null }
  | { kind: "keyboardInteractive"; credentialRef: string }
  | { kind: "keyboardInteractivePrompt" };

export type SavedJumpHost = {
  host: string;
  port: number;
  username: string;
  known_hosts_path?: string | null;
  pinned_fingerprint?: string | null;
  server_alive_interval?: number | null;
  auth: SavedAuth;
};

export const MAX_SERVER_ALIVE_INTERVAL_SECONDS = 86_400;
