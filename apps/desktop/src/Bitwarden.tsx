import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Lock, RefreshCw } from "lucide-react";
import { onEnter } from "./keys";
import { ManagedItems, type ManagedItem } from "./ManagedItems";

type BitwardenStatus = { installed: boolean; signedIn: boolean; unlocked: boolean; server: string | null; account: string | null };

/** Sits inside other forms, so nothing here may be a form or a submit button. */
export function BitwardenPanel({ onPick }: { onPick?: (item: ManagedItem) => void }) {
  const [status, setStatus] = useState<BitwardenStatus | null>(null);
  const [items, setItems] = useState<ManagedItem[] | null>(null);
  const [password, setPassword] = useState("");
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
    setItems(next.unlocked ? await invoke<ManagedItem[]>("bitwarden_items") : null);
  };
  useEffect(() => { void run(() => show("bitwarden_status")); }, []);

  const unlock = () => {
    if (busy || !password) return;
    const passphrase = password;
    setPassword("");
    void run(() => show("bitwarden_unlock", { payload: { passphrase } }));
  };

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
                : <ManagedItems manager="Bitwarden" items={items} onPick={onPick} />}
  </section>;
}
