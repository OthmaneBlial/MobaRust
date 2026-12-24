import { Channel, invoke } from "@tauri-apps/api/core";
import { renewPassword } from "./renew-password";
import type { FtpConnectRequest } from "./connection-requests";
import type { FtpOptions, SavedSession } from "./saved-session";
import { createSshAuthHandler, type SshAuthEvent } from "./ssh-authentication";
import { confirmAction } from "./text-prompt";
import { t } from "./i18n.ts";

export const FTP_SECURITY: Record<FtpOptions["security"], string> = {
  explicit: t("FTPS · encrypted"),
  implicit: t("FTPS · encrypted from the first byte (port 990)"),
  none: t("FTP · not encrypted"),
};

export type FtpForm = FtpOptions & { username: string; credentialId: string };

export const NEW_FTP: FtpForm = { security: "explicit", username: "", credentialId: "" };

type FtpFailure = { message: string; certificate?: { fingerprint: string; reason: string }; refusedCredential?: string };

/** Certificates trusted for connections that are not saved, until the program ends. */
const trusted = new Map<string, string>();

/** Connects, and asks about a certificate this computer does not trust. The request comes back with the certificate the user trusted. */
export async function openFtp(request: FtpConnectRequest, onError: (message: string) => void): Promise<{ terminalId: string; host: string; request: FtpConnectRequest }> {
  const address = `${request.host}:${request.port}`;
  if (!request.trustedCertificate && trusted.has(address)) request = { ...request, trustedCertificate: trusted.get(address) };
  for (;;) {
    const authEvents = new Channel<SshAuthEvent>();
    authEvents.onmessage = createSshAuthHandler(onError, t("Sign in to FTP"));
    try {
      return { ...await invoke<{ terminalId: string; host: string }>("ftp_connect", { request, authEvents }), request };
    } catch (error) {
      const failure = error && typeof error === "object" && "message" in error ? error as FtpFailure : { message: String(error) };
      if (failure.certificate) {
        const { fingerprint, reason } = failure.certificate;
        if (!await confirmAction(t("This computer does not trust the certificate of {address}: {reason}.\n\nCompare this fingerprint (SHA-256) with the one the owner of the server gives you:\n{fingerprint}\n\nMobaRust will then accept only this certificate.", { address, reason, fingerprint }), t("Trust this certificate?"), t("Trust and connect"))) throw failure;
        trusted.set(address, fingerprint);
        request = { ...request, trustedCertificate: fingerprint };
      } else if (!failure.refusedCredential || !await renewPassword(failure.refusedCredential, request.host)) throw failure;
    }
  }
}

export function ftpRequestFrom(session: SavedSession): FtpConnectRequest {
  const { security = "explicit", trusted_certificate: trustedCertificate } = session.options?.ftp ?? {};
  return {
    host: session.hostname,
    port: session.port,
    username: session.username ?? "anonymous",
    credentialId: session.auth.kind === "password" ? session.auth.credentialRef : undefined,
    security,
    trustedCertificate,
  };
}

/** The saved session with the certificate the user trusted, or null when nothing changed. */
export function withCertificate(session: SavedSession, trusted_certificate: string | undefined): SavedSession | null {
  if (!trusted_certificate || session.options?.ftp?.trusted_certificate === trusted_certificate) return null;
  return { ...session, options: { ...session.options, ftp: { security: "explicit", ...session.options?.ftp, trusted_certificate } } };
}
