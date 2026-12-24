import { t } from "./i18n.ts";

export type QuickConnectUriProtocol = "ssh" | "telnet" | "rdp" | "vnc" | "ftp";

export type QuickConnectUri = {
  protocol: QuickConnectUriProtocol;
  host: string;
  port: number;
  username: string;
};

function containsControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code <= 0x1f || code === 0x7f;
  });
}

/** Reads a URI, `user@host:port`, or a plain host. Without a scheme it uses `defaultProtocol`. */
export function parseQuickConnectUri(value: string, defaultProtocol: QuickConnectUriProtocol = "ssh"): QuickConnectUri {
  const input = value.trim();
  if (!input) throw new Error(t("Enter user@host, a host name, or an ssh://, telnet://, rdp://, vnc://, ftp:// or ftps:// address."));
  if (containsControlCharacter(input)) throw new Error(t("The connection address is invalid."));
  let parsed: URL;
  try {
    // A bare IPv6 address needs brackets before it can be read as a URL.
    const address = input.replace(/^([^@]*@)?([0-9a-f]*:[0-9a-f:.]*:[0-9a-f:.]*)$/i, "$1[$2]");
    parsed = new URL(input.includes("://") ? input : `${defaultProtocol}://${address}`);
  } catch {
    throw new Error(t("The connection address is invalid. Use user@host, host:port, or an ssh:// address."));
  }
  const scheme = parsed.protocol.slice(0, -1);
  const protocol = (scheme === "ftps" ? "ftp" : scheme) as QuickConnectUriProtocol;
  if (!["ssh", "telnet", "rdp", "vnc", "ftp"].includes(protocol)) {
    throw new Error(t("Only ssh://, telnet://, rdp://, vnc://, ftp:// and ftps:// URIs are supported."));
  }
  if (parsed.password) {
    throw new Error(t("Passwords in URIs are not accepted. Use a native vault reference."));
  }
  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new Error(t("URI paths and query options are not accepted in Quick Connect."));
  }
  let username = "";
  try {
    username = decodeURIComponent(parsed.username);
  } catch {
    throw new Error(t("The URI username encoding is invalid."));
  }
  // URL.hostname retains brackets around IPv6 literals. Remove only this
  // syntax wrapper; never resolve a hostname or otherwise alter its value.
  const host = parsed.hostname.trim().replace(/^\[|\]$/g, "");
  if (!host || containsControlCharacter(host) || containsControlCharacter(username)) {
    throw new Error(t("The URI host or username is invalid."));
  }
  // The URL parser drops port 21 of ftp://, which is the default anyway.
  const port = parsed.port ? Number(parsed.port) : ({ ssh: 22, telnet: 23, rdp: 3389, vnc: 5900, ftp: 21, ftps: 990 }[scheme] ?? 0);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(t("The URI port must be between 1 and 65535."));
  }
  return { protocol, host, port, username };
}
