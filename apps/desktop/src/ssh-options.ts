/** What an SSH session asks for beyond address and sign-in, as `SshOptions` in the core knows it. */
export type SshOptions = {
  proxy?: Proxy | null;
  agent_forwarding?: boolean;
};

/** What the status bar says about an open connection. */
export function sshNotes(options: SshOptions | undefined): string[] {
  return options?.agent_forwarding ? ["agent forwarded"] : [];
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
  if (quote) throw new Error(`The proxy command has an open ${quote}`);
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
    if (!words.length) throw new Error("Enter the proxy command.");
    return { kind, arguments: words };
  }
  if (credentialRef.trim() && !username.trim()) throw new Error("The password of the proxy needs a user name.");
  return { kind, host: host.trim(), port: Number(port), ...username.trim() && { username: username.trim() }, ...credentialRef.trim() && { credential_ref: credentialRef.trim() } };
}

/** The program that a connection starts on this computer, if any. */
export function proxyProgram(request: { ssh?: SshOptions; jumpHosts?: Array<{ ssh?: SshOptions }> }): string | undefined {
  const proxy = request.ssh?.proxy ?? request.jumpHosts?.[0]?.ssh?.proxy;
  return proxy?.kind === "command" ? joinArguments(proxy.arguments) : undefined;
}
