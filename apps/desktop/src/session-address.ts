import type { SavedSession } from "./saved-session";

/** The edited session at this host and port. A trusted key or certificate belongs to one server, so it does not follow to another. */
export function withAddress(saved: SavedSession, edited: SavedSession, host: string, port: number): SavedSession {
  const hostname = host.trim().replace(/^\[(.*)\]$/, "$1");
  if (hostname === saved.hostname && port === saved.port) return edited;
  const { ftp, desktop } = edited.options ?? {};
  const options = edited.options && {
    ...edited.options,
    ...(ftp ? { ftp: { ...ftp, trusted_certificate: undefined } } : {}),
    ...(desktop ? { desktop: { ...desktop, trusted_certificate: undefined } } : {}),
  };
  return { ...edited, hostname, port, pinned_fingerprint: null, options };
}
