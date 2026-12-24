import type { DesktopProtocol, RemoteDesktopConnectRequest } from "./connection-requests";
import type { RemoteDesktopProfileDraft, RemoteDesktopProfileValue } from "./remote-desktop-profile";
import type { SavedSession } from "./saved-session";

/** What a remote desktop session keeps besides its display profile. */
export type DesktopOptions = {
  /** SHA-256 of the certificate the user trusted. */
  trusted_certificate?: string;
  /** The SSH session whose server opens the connection. */
  through?: string;
  /** RDP only: sends keys instead of characters, for this Windows keyboard layout. */
  keyboard_layout?: number;
  view_only?: boolean;
  /** Keeps the saved resolution instead of the size of the tab. */
  fixed_size?: boolean;
  /** Asks for one remote pixel per pixel of a high-density screen. */
  sharp?: boolean;
};

export type DesktopCapabilities = {
  protocol: DesktopProtocol;
  clipboard: boolean;
  serverResize: boolean;
  transportEncrypted: boolean;
  files: boolean;
  typedText: boolean;
};

export type CursorShape = { kind: "default" } | { kind: "hidden" } | { kind: "picture"; width: number; height: number; hotspotX: number; hotspotY: number; pixels: string };

export type Refusal =
  | { kind: "certificate"; fingerprint: string; reason: string; changed: boolean }
  | { kind: "unencrypted" }
  | { kind: "signIn"; again: boolean; needsName: boolean };

export type DesktopEvent =
  | { event: "hello"; payload: { version: number } }
  | { event: "capabilities"; payload: { capabilities: DesktopCapabilities } }
  | { event: "state"; payload: { state: "created" | "starting" | "ready" | "active" | "reconnecting" | "stopping" | "stopped" | "crashed" | "failed" } }
  | { event: "framebuffer"; payload: { width: number; height: number; generation: number } }
  | { event: "cursor"; payload: { shape: CursorShape } }
  | { event: "refused"; payload: { refusal: Refusal } }
  | { event: "files"; payload: { files: { name: string; size: number | null; folder: boolean }[]; total: number } }
  | { event: "fileProgress"; payload: { name: string; done: number; total: number | null } }
  | { event: "filesSaved"; payload: { count: number; problem: string | null } }
  | { event: "clipboard"; payload: { text: string } }
  | { event: "diagnostic"; payload: { level: string; message: string } };

export type DesktopForm = RemoteDesktopProfileDraft & { username: string; credentialId: string; options: DesktopOptions };

export const NEW_DESKTOP: DesktopForm = {
  username: "", credentialId: "", domain: "", width: "1280", height: "720", colorDepth: "32", vncQuality: "balanced",
  clipboardEnabled: false, allowInsecureVnc: false, reconnectEnabled: true, reconnectAttempts: "3", options: {},
};

export function desktopFormFrom(session: SavedSession): DesktopForm {
  const profile = session.remote_desktop_profile;
  return {
    username: session.username ?? "",
    credentialId: "credentialRef" in session.auth ? session.auth.credentialRef ?? "" : "",
    domain: profile?.domain ?? "",
    gatewayEndpoint: profile?.gateway?.endpoint,
    gatewayUsername: profile?.gateway?.username,
    gatewayCredentialRef: profile?.gateway?.credential_ref,
    width: String(profile?.width ?? NEW_DESKTOP.width),
    height: String(profile?.height ?? NEW_DESKTOP.height),
    colorDepth: String(profile?.color_depth ?? NEW_DESKTOP.colorDepth),
    vncQuality: profile?.vnc_quality ?? NEW_DESKTOP.vncQuality,
    clipboardEnabled: profile?.clipboard_enabled ?? false,
    allowInsecureVnc: profile?.allow_insecure_vnc ?? false,
    reconnectEnabled: profile?.reconnect_enabled ?? true,
    reconnectAttempts: String(profile?.reconnect_attempts ?? NEW_DESKTOP.reconnectAttempts),
    options: session.options?.desktop ?? {},
  };
}

export function desktopRequest(target: { protocol: DesktopProtocol; host: string; port: number; username: string; credentialId?: string }, profile: RemoteDesktopProfileValue): RemoteDesktopConnectRequest {
  return {
    ...target,
    domain: profile.domain ?? undefined,
    gatewayEndpoint: profile.gateway?.endpoint,
    gatewayUsername: profile.gateway?.username,
    gatewayCredentialId: profile.gateway?.credential_ref,
    width: profile.width,
    height: profile.height,
    colorDepth: profile.color_depth,
    audioEnabled: false,
    clipboardEnabled: profile.clipboard_enabled,
    vncQuality: profile.vnc_quality,
    allowInsecureVnc: profile.allow_insecure_vnc,
    reconnectEnabled: profile.reconnect_enabled,
    reconnectAttempts: profile.reconnect_attempts,
  };
}

/** The saved session with what the user answered while it connected. */
export function withDesktop(session: SavedSession, request: RemoteDesktopConnectRequest, desktop: DesktopOptions): SavedSession {
  const profile = session.remote_desktop_profile;
  return {
    ...session,
    username: request.username || null,
    auth: request.credentialId ? { kind: "password", credentialRef: request.credentialId } : session.auth,
    remote_desktop_profile: profile && { ...profile, domain: request.domain ?? null, allow_insecure_vnc: request.allowInsecureVnc },
    options: { ...session.options, desktop },
  };
}

/** `OFFICE\ana` holds the domain as well. */
export function splitUserName(text: string): { username: string; domain?: string } {
  const [, domain, username] = /^([^\\]+)\\(.+)$/.exec(text.trim()) ?? [];
  return username ? { username, domain } : { username: text.trim() };
}

/** The size to ask the remote computer for. `null` while the tab is hidden. */
export function desktopSize(protocol: DesktopProtocol, width: number, height: number, density = 1): { width: number; height: number; scale: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const scale = Math.min(5, Math.max(1, density));
  // The VNC library takes no more pixels than this, and RDP wants an even width.
  const most = protocol === "vnc" ? 8_294_400 : 16_777_216;
  const wide = Math.min(4096, Math.max(320, width * scale));
  const high = Math.min(4096, Math.max(200, height * scale));
  const fit = Math.min(1, Math.sqrt(most / (wide * high)));
  return { width: Math.floor(wide * fit / 2) * 2, height: Math.floor(high * fit / 2) * 2, scale: Math.round(scale * 100) };
}
