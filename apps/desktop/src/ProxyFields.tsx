import { PasswordPicker } from "./PasswordPicker";
import { PROXY_PORTS, type ProxyDraft } from "./ssh-options";

/** How a connection leaves this computer. */
export function ProxyFields({ draft, onChange }: { draft: ProxyDraft; onChange: (draft: ProxyDraft) => void }) {
  const change = (part: Partial<ProxyDraft>) => onChange({ ...draft, ...part });
  return <>
    <label className="quick-connect-wide">
      Connect through
      <select value={draft.kind} onChange={(event) => {
        const kind = event.target.value as ProxyDraft["kind"];
        const usual = Object.values<string>(PROXY_PORTS).includes(draft.port) || !draft.port;
        change({ kind, ...usual && (kind === "socks5" || kind === "http") && { port: PROXY_PORTS[kind] } });
      }}>
        <option value="none">Nothing in between</option>
        <option value="socks5">SOCKS5 proxy</option>
        <option value="http">HTTP proxy (CONNECT)</option>
        <option value="command">A program on this computer</option>
      </select>
      <small>{draft.kind === "none" ? "Connects to the server, or to the jump host when there is one." : "Comes before the jump host when there is one. The host key is still checked."}</small>
    </label>
    {(draft.kind === "socks5" || draft.kind === "http") && <>
      <label>
        Proxy address
        <input required value={draft.host} onChange={(event) => change({ host: event.target.value })} placeholder="proxy.example.com" autoComplete="off" autoCapitalize="off" spellCheck={false} />
      </label>
      <label>
        Proxy port
        <input required type="number" min="1" max="65535" value={draft.port} onChange={(event) => change({ port: event.target.value })} />
      </label>
      <label className="quick-connect-wide">
        Proxy user <span className="optional">optional</span>
        <input value={draft.username} onChange={(event) => change({ username: event.target.value })} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      </label>
      <label className="quick-connect-wide">
        Proxy password <span className="optional">vault reference</span>
        <input value={draft.credentialRef} onChange={(event) => change({ credentialRef: event.target.value })} placeholder="proxy-password" autoComplete="off" spellCheck={false} />
      </label>
      {draft.username.trim() && <>
        <div className="quick-connect-wide"><PasswordPicker onPick={(item) => change({ credentialRef: item.credentialId })} /></div>
        <small className="quick-connect-wide">This login reaches the proxy without encryption. That is how these proxies work.</small>
      </>}
    </>}
    {draft.kind === "command" && <label className="quick-connect-wide">
      Proxy command
      <input required value={draft.command} onChange={(event) => change({ command: event.target.value })} placeholder="cloudflared access ssh --hostname %h" autoComplete="off" autoCapitalize="off" spellCheck={false} />
      <small>Starts without a shell, so pipes and variables do not work. %h is the host, %p the port and %r the user. Use quotes around spaces.</small>
    </label>}
  </>;
}
