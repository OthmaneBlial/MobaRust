import { useEffect, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Eye, KeyRound, Lock, RefreshCw } from "lucide-react";
import { showSavedPassword } from "./credentials";

type BitwardenStatus = { installed: boolean; signedIn: boolean; unlocked: boolean; server: string | null; account: string | null };
type BitwardenItem = { credentialId: string; name: string; username: string | null; folder: string | null; shared: boolean };

const PAGE = 50;

/** Sits inside other forms, so nothing here may be a form or a submit button. */
export function BitwardenPicker({ onPick }: { onPick: (item: BitwardenItem) => void }) {
  const [open, setOpen] = useState(false);
  return open
    ? <BitwardenPanel onPick={(item) => { onPick(item); setOpen(false); }} />
    : <button type="button" className="outline-button bitwarden-open" onClick={() => setOpen(true)}><KeyRound size={14} /> Choose from Bitwarden or Vaultwarden</button>;
}

export function BitwardenPanel({ onPick }: { onPick?: (item: BitwardenItem) => void }) {
  const [status, setStatus] = useState<BitwardenStatus | null>(null);
  const [items, setItems] = useState<BitwardenItem[] | null>(null);
  const [password, setPassword] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const run = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await step(); } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const show = async (command: string, args?: Record<string, unknown>) => {
    const next = await invoke<BitwardenStatus>(command, args);
    setStatus(next);
    setItems(next.unlocked ? await invoke<BitwardenItem[]>("bitwarden_items") : null);
  };
  useEffect(() => { void run(() => show("bitwarden_status")); }, []);

  const unlock = () => {
    if (busy || !password) return;
    const passphrase = password;
    setPassword("");
    void run(() => show("bitwarden_unlock", { payload: { passphrase } }));
  };
  const onEnter = (action?: () => void) => (event: KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    action?.();
  };

  const wanted = query.trim().toLowerCase();
  const found = items?.filter(({ name, username, folder }) => `${folder ?? ""} ${name} ${username ?? ""}`.toLowerCase().includes(wanted)) ?? [];

  return <section className="bitwarden-panel" aria-label="Bitwarden" aria-busy={busy}>
    <header><strong>Bitwarden</strong><span>{status?.account ? `${status.account}${status.server ? ` · ${status.server}` : ""}` : "Works with Vaultwarden too"}</span>
      {status?.unlocked && <>
        <button type="button" className="icon-button" title="Read the vault again" aria-label="Read the Bitwarden vault again" disabled={busy} onClick={() => void run(() => show("bitwarden_status"))}><RefreshCw className={busy ? "spin" : ""} size={14} /></button>
        <button type="button" className="icon-button" title="Lock Bitwarden" aria-label="Lock Bitwarden" disabled={busy} onClick={() => void run(() => show("bitwarden_lock"))}><Lock size={14} /></button>
      </>}
    </header>
    {error && <div className="connect-error-inline" role="alert">{error}</div>}
    {!status ? <p>{busy ? "Looking for Bitwarden…" : "Bitwarden could not be read."}</p>
        : !status.installed ? <p>Install the official Bitwarden command-line tool (<code>bw</code>), then open this again.</p>
          : !status.signedIn ? <p>Sign in once from a local terminal. For your own Vaultwarden, run <code>bw config server https://your-server</code> first. Then run <code>bw login</code> and open this again.</p>
            : !status.unlocked ? <div className="bitwarden-unlock">
              <input type="password" aria-label="Bitwarden master password" placeholder="Master password" autoComplete="off" value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} onKeyDown={onEnter(unlock)} />
              <button type="button" className="primary-button" disabled={busy || !password} onClick={unlock}>{busy ? "Unlocking…" : "Unlock"}</button>
            </div>
              : !items ? <p>{busy ? "Reading your vault…" : "The vault could not be read."}</p>
                : <>
                  <input type="search" aria-label="Search Bitwarden" placeholder="Search by name, user or folder" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onEnter()} />
                  {found.length === 0 ? <p>{items.length ? "Nothing matches." : "This vault has no logins."}</p> : <ul>{found.slice(0, PAGE).map((item) => <li key={item.credentialId}>
                    <div><strong>{item.name}</strong><small>{[item.username, item.folder, item.shared && "Shared"].filter(Boolean).join(" · ")}</small></div>
                    <button type="button" className="icon-button" title="Show password" aria-label={`Show the password of ${item.name}`} disabled={busy} onClick={() => void run(() => showSavedPassword(item.credentialId))}><Eye size={14} /></button>
                    {onPick && <button type="button" className="outline-button" onClick={() => onPick(item)}>Use</button>}
                  </li>)}</ul>}
                  {found.length > PAGE && <p>{`${found.length - PAGE} more. Search to narrow the list.`}</p>}
                </>}
  </section>;
}
