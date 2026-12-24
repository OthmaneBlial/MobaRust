import type { PortForward } from "./forwards";
import { t } from "./i18n.ts";

/** What an SSH session asks for beyond address and sign-in, as `SshOptions` in the core knows it. */
export type SshOptions = {
  proxy?: Proxy | null;
  agent_forwarding?: boolean;
  compression?: boolean;
  old_algorithms?: Partial<Record<OldAlgorithm, boolean>>;
  x11_limited?: boolean;
  start?: ShellStart;
  files?: "always" | "never";
  forwards?: PortForward[];
  mosh?: { ports?: [number, number] };
};

export const SHELL_STARTS = {
  shell: t("Login shell, with the startup command typed in"),
  command: t("Only the startup command"),
  command_then_shell: t("The startup command, then the login shell"),
  su: t("Root shell with su -"),
  sudo: t("Root shell with sudo -i"),
};

export type ShellStart = keyof typeof SHELL_STARTS;

export const startsAsRoot = (options: SshOptions | undefined) => options?.start === "su" || options?.start === "sudo";

/** "60000-60010" or a single port. */
export function moshPorts(text: string): [number, number] | undefined {
  const [first, last = first] = text.split("-").map((part) => Number(part.trim()));
  return text.trim() ? [first, last] : undefined;
}

export type X11Draft = { display: string; singleConnection: boolean; limited: boolean };

export function x11Draft(session: { x11_display?: string | null; x11_single_connection?: boolean; options?: { ssh?: SshOptions } }): X11Draft | null {
  return session.x11_display ? { display: session.x11_display, singleConnection: session.x11_single_connection ?? false, limited: session.options?.ssh?.x11_limited ?? false } : null;
}

/** The same names stand in the messages of `algorithms.rs`. */
export const OLD_ALGORITHMS = [
  { id: "sha1_key_exchange", label: t("SHA-1 key exchange"), detail: "diffie-hellman-group14-sha1, group-exchange-sha1" },
  { id: "group1", label: t("1024-bit key exchange"), detail: "diffie-hellman-group1-sha1" },
  { id: "ssh_rsa_host_key", label: t("RSA host key with SHA-1"), detail: "ssh-rsa" },
  { id: "aes_cbc", label: t("AES-CBC encryption"), detail: "aes256-cbc, aes192-cbc, aes128-cbc" },
  { id: "hmac_sha1", label: t("SHA-1 integrity check"), detail: "hmac-sha1" },
] as const;

export type OldAlgorithm = (typeof OLD_ALGORITHMS)[number]["id"];

export const allowsOldAlgorithms = (options: SshOptions | undefined) => OLD_ALGORITHMS.some(({ id }) => options?.old_algorithms?.[id]);

/** What the tab and the status bar say about an open connection. */
export function sshNotes(options: SshOptions | undefined): string[] {
  return [...(options?.agent_forwarding ? [t("agent forwarded")] : []), ...(allowsOldAlgorithms(options) ? [t("old algorithms allowed")] : [])];
}

export type ProxyServer = { host: string; port: number; username?: string | null; credential_ref?: string | null };

export type Proxy =
  | ({ kind: "socks5" | "http" } & ProxyServer)
  | { kind: "command"; arguments: string[] };

/** Splits at spaces. Quotes keep spaces together; everything else is plain text, as no shell reads it. */
export function splitArguments(text: string): string[] {
  const found: string[] = [];
  let word: string | null = null;
  let quote = "";
  for (const character of text) {
    if (quote) {
      if (character === quote) quote = "";
      else word += character;
    } else if (character === '"' || character === "'") {
      quote = character;
      word ??= "";
    } else if (/\s/.test(character)) {
      if (word !== null) found.push(word);
      word = null;
    } else {
      word = (word ?? "") + character;
    }
  }
  if (quote) throw new Error(t("The proxy command has an open {quote}", { quote }));
  if (word !== null) found.push(word);
  return found;
}

export function joinArguments(words: string[]): string {
  return words.map((word) => word && !/[\s"']/.test(word) ? word
    // A word with both kinds of quotes becomes several quoted pieces.
    : (word.match(/[^"]+|"+/g) ?? [""]).map((piece) => piece.startsWith('"') ? `'${piece}'` : `"${piece}"`).join("")).join(" ");
}

/** The text of the form while it is edited. */
export type ProxyDraft = { kind: "none" | Proxy["kind"]; host: string; port: string; username: string; credentialRef: string; command: string };

export const PROXY_PORTS = { socks5: "1080", http: "3128" };

export function proxyDraft(proxy: Proxy | null | undefined): ProxyDraft {
  const empty: ProxyDraft = { kind: "none", host: "", port: "", username: "", credentialRef: "", command: "" };
  if (!proxy) return empty;
  if (proxy.kind === "command") return { ...empty, kind: "command", command: joinArguments(proxy.arguments) };
  return { ...empty, kind: proxy.kind, host: proxy.host, port: String(proxy.port), username: proxy.username ?? "", credentialRef: proxy.credential_ref ?? "" };
}

export function proxyFromDraft({ kind, host, port, username, credentialRef, command }: ProxyDraft): Proxy | undefined {
  if (kind === "none") return undefined;
  if (kind === "command") {
    const words = splitArguments(command);
    if (!words.length) throw new Error(t("Enter the proxy command."));
    return { kind, arguments: words };
  }
  if (credentialRef.trim() && !username.trim()) throw new Error(t("The password of the proxy needs a user name."));
  return { kind, host: host.trim(), port: Number(port), ...username.trim() && { username: username.trim() }, ...credentialRef.trim() && { credential_ref: credentialRef.trim() } };
}

/** The program that a connection starts on this computer, if any. */
export function proxyProgram(request: { ssh?: SshOptions; jumpHosts?: Array<{ ssh?: SshOptions }> }): string | undefined {
  const proxy = request.ssh?.proxy ?? request.jumpHosts?.[0]?.ssh?.proxy;
  return proxy?.kind === "command" ? joinArguments(proxy.arguments) : undefined;
}
