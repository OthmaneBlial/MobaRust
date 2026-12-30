import { t } from "./i18n.ts";

export function sanitizeTerminalErrorDetail(reason: string | null | undefined): string | null {
  const safeReason = reason?.replace(/[\p{Cc}\p{Bidi_Control}]/gu, " ").replace(/\s+/g, " ").trim();
  if (!safeReason) return null;
  return safeReason.length > 240 ? `${safeReason.slice(0, 237)}...` : safeReason;
}

function isRemoteProtocol(protocol: string | null): protocol is "ssh" | "telnet" | "serial" {
  return protocol === "ssh" || protocol === "telnet" || protocol === "serial";
}

export function remoteSessionStateError(
  protocol: string | null,
  state: "reconnecting" | "failed",
  reason: string | null | undefined,
): string | null {
  const detail = sanitizeTerminalErrorDetail(reason);
  if (!isRemoteProtocol(protocol) || !detail) return null;
  return state === "reconnecting" && waitsForUser(protocol) ? `${protocol.toUpperCase()}: ${detail}` : `${protocol.toUpperCase()} ${state}: ${detail}`;
}

/** Nothing tries again by itself on a Telnet or serial line. */
const waitsForUser = (protocol: string | null) => protocol === "telnet" || protocol === "serial";

/** What "reconnecting" means for a tab. With a reason, a Telnet or serial line dropped and waits for the user. */
export function remoteSessionDropStatus(protocol: string | null, reason: string | null | undefined): "closed" | "reconnecting" {
  return waitsForUser(protocol) && reason ? "closed" : "reconnecting";
}

export function remoteSessionCloseError(
  protocol: string | null,
  reason: string | undefined,
): string | null {
  const detail = sanitizeTerminalErrorDetail(reason);
  if (!isRemoteProtocol(protocol) || !detail || detail === "closed" || detail === "closed by application") return null;
  return t("{value} session closed: {detail}", { value: protocol.toUpperCase(), detail });
}

// SSH removes the exhausted session before emitting disconnected/closed.
// Keep its failure visible; Telnet/serial manage resumable failures separately.
export function remoteSessionCloseStatus(
  protocol: string | null,
  reason: string | null | undefined,
): "closed" | "error" {
  return protocol === "ssh" && remoteSessionCloseError(protocol, reason ?? undefined)
    ? "error"
    : "closed";
}
