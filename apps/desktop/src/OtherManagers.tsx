import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Lock, RefreshCw } from "lucide-react";
import { onEnter } from "./keys";
import { ManagedItems, type ManagedItem } from "./ManagedItems";
import { readUiPref, writeUiPref } from "./workspace-layout";

type Status = { installed: boolean; unlocked: boolean };
type Panel = { onPick?: (item: ManagedItem) => void };

function useManager(manager: "onepassword" | "keepassxc") {
  const [status, setStatus] = useState<Status | null>(null);
  const [items, setItems] = useState<ManagedItem[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const run = async (step: () => Promise<ManagedItem[] | null>) => {
    setBusy(true);
    setError(null);
    try { setItems(await step()); } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const read = () => run(async () => {
    const next = await invoke<Status>("password_manager_status", { manager });
    setStatus(next);
    return next.installed && next.unlocked ? invoke<ManagedItem[]>("password_manager_items", { manager }) : null;
  });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read once when the page opens
  useEffect(() => { void read(); }, []);
  return { status, items, busy, error, run, read };
}

export function OnePasswordPanel({ onPick }: Panel) {
  const { status, items, busy, error, read } = useManager("onepassword");
  return <section className="bitwarden-panel" aria-label="1Password" aria-busy={busy}>
    <header><strong>1Password</strong><span>Your 1Password app asks you to approve each use</span>
      {status?.installed && <button type="button" className="icon-button" title="Read the list again" aria-label="Read the 1Password list again" disabled={busy} onClick={() => void read()}><RefreshCw className={busy ? "spin" : ""} size={14} /></button>}
    </header>
    {error && <div className="connect-error-inline" role="alert">{error}</div>}
    {status && !status.installed ? <p>Install the official 1Password command-line tool (<code>op</code>), then open this again.</p>
      : items ? <ManagedItems manager="1Password" items={items} onPick={onPick} />
        : <p>{busy ? "Reading 1Password…" : "In the 1Password app, open Settings → Developer and turn on “Integrate with 1Password CLI”. Then read the list again."}</p>}
  </section>;
}

export function KeePassXcPanel({ onPick }: Panel) {
  const { status, items, busy, error, run, read } = useManager("keepassxc");
  const [path, setPath] = useState(() => readUiPref("keepassxc-file") ?? "");
  const [keyFile, setKeyFile] = useState(() => readUiPref("keepassxc-key-file") ?? "");
  const [password, setPassword] = useState("");
  const unlock = () => {
    if (busy || !path.trim()) return;
    const passphrase = password;
    setPassword("");
    void run(async () => {
      const list = await invoke<ManagedItem[]>("keepassxc_unlock", { path, keyFile: keyFile.trim() || null, payload: { passphrase } });
      writeUiPref("keepassxc-file", path.trim());
      writeUiPref("keepassxc-key-file", keyFile.trim());
      return list;
    });
  };
  const lock = () => void run(async () => {
    await invoke("keepassxc_lock");
    return null;
  });
  return <section className="bitwarden-panel" aria-label="KeePassXC" aria-busy={busy}>
    <header><strong>KeePassXC</strong><span>{items ? path : "Works with .kdbx files"}</span>
      {items && <>
        <button type="button" className="icon-button" title="Read the file again" aria-label="Read the KeePassXC file again" disabled={busy} onClick={() => void read()}><RefreshCw className={busy ? "spin" : ""} size={14} /></button>
        <button type="button" className="icon-button" title="Lock KeePassXC" aria-label="Lock KeePassXC" disabled={busy} onClick={lock}><Lock size={14} /></button>
      </>}
    </header>
    {error && <div className="connect-error-inline" role="alert">{error}</div>}
    {!status ? <p>Looking for KeePassXC…</p>
      : !status.installed ? <p>Install KeePassXC. MobaRust uses its command-line tool (<code>keepassxc-cli</code>).</p>
        : items ? <ManagedItems manager="KeePassXC" items={items} onPick={onPick} />
          : <>
            <label>Password file<input value={path} disabled={busy} placeholder="~/Passwords.kdbx" autoComplete="off" spellCheck={false} onChange={(event) => setPath(event.target.value)} onKeyDown={onEnter(unlock)} /></label>
            <label>Key file <span className="optional">optional</span><input value={keyFile} disabled={busy} autoComplete="off" spellCheck={false} onChange={(event) => setKeyFile(event.target.value)} onKeyDown={onEnter(unlock)} /></label>
            <div className="bitwarden-unlock">
              <input type="password" aria-label="KeePassXC master password" placeholder="Master password" autoComplete="off" value={password} disabled={busy} onChange={(event) => setPassword(event.target.value)} onKeyDown={onEnter(unlock)} />
              <button type="button" className="primary-button" disabled={busy || !path.trim()} onClick={unlock}>{busy ? "Unlocking…" : "Unlock"}</button>
            </div>
            <p>The master password stays in memory until you lock KeePassXC here or close MobaRust.</p>
          </>}
  </section>;
}
