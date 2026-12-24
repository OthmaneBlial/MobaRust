import type { QuickConnectUri } from "./connection-uri";
import { resolveSavedJumpAlias } from "./saved-jump-alias";
import type { DesktopOptions } from "./desktop-session";
import type { WebOptions } from "./web-session";
import type { FtpOptions, SavedAuth, SavedSession } from "./saved-session";
import type { SignInStep } from "./sign-in";
import { type SshOptions, startsAsRoot } from "./ssh-options";

export type DesktopProtocol = "rdp" | "vnc";

export type RemoteDesktopConnectRequest = {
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

export type SshAuthRequest =
  | { method: "agent" }
  | { method: "agentSocket"; path: string; requireBinding: boolean }
  | { method: "keyboardInteractivePrompt" }
  | { method: "privateKey"; path: string; passphraseCredentialId?: string }
  | { method: "password"; credentialId: string }
  | { method: "keyboardInteractive"; credentialId: string };

export type SshConnectRequest = {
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
  signIn?: SignInStep[];
  ssh?: SshOptions;
  reconnectAttempts?: number;
  connectTimeoutMs?: number;
  cols: number;
  rows: number;
};

export type SshJumpHostRequest = {
  host: string;
  port: number;
  username: string;
  auth: SshAuthRequest;
  knownHostsPath?: string;
  pinnedFingerprint?: string;
  serverAliveInterval?: number;
  ssh?: SshOptions;
};

export type TelnetConnectRequest = {
  host: string;
  port: number;
  terminal: string;
  encoding: "utf-8" | "windows-1252";
  columns: number;
  rows: number;
  signIn?: SignInStep[];
};

export type SerialConnectRequest = {
  device: string;
  baudRate: number;
  dataBits: "five" | "six" | "seven" | "eight";
  stopBits: "one" | "two";
  parity: "none" | "odd" | "even";
  flowControl: "none" | "software" | "hardware";
  lineEnding: "none" | "cr-lf" | "cr" | "lf";
  localEcho?: boolean;
  signIn?: SignInStep[];
};

export type ConnectionTarget =
  | { kind: "ftp"; request: FtpConnectRequest }
  | { kind: "web"; request: WebOptions }
  | { kind: "ssh"; request: SshConnectRequest }
  | { kind: "telnet"; request: TelnetConnectRequest }
  | { kind: "serial"; request: SerialConnectRequest }
  | { kind: "desktop"; request: RemoteDesktopConnectRequest; options: DesktopOptions };

export type FtpConnectRequest = { host: string; port: number; username: string; credentialId?: string; security: FtpOptions["security"]; trustedCertificate?: string };

export type SaveAs = { name: string; folder?: string };

export type QuickConnectPreset = { target?: QuickConnectUri; folder?: string };

export function requestFromSavedAuth(auth: SavedAuth): SshConnectRequest["auth"] | null {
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

export const MAX_SSH_JUMP_HOSTS = 8;

export function requestFromSavedSession(session: SavedSession, catalog: SavedSession[], visited = new Set<string>(), remainingHops = MAX_SSH_JUMP_HOSTS): SshConnectRequest | null {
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
        ssh: jumpRequest.ssh,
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
    startupCommand: startsAsRoot(session.options?.ssh) ? undefined : session.startup_command ?? undefined,
    ssh: session.options?.ssh,
    signIn: session.options?.sign_in,
    jumpHosts: jumpHosts.length > 0 ? jumpHosts : undefined,
    cols: 120,
    rows: 32,
  };
}
