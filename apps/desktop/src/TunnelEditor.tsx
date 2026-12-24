import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { NumberInput } from "./DialogSections";
import { ForwardFields } from "./ForwardFields";
import { cleanForward, newForward, samePort, type PortForward, type SavedTunnel } from "./forwards";
import { Modal } from "./Modal";
import type { SavedSession } from "./saved-session";
import { t } from "./i18n.ts";

export type TunnelDraft = { saved: SavedTunnel | null } | { terminalId: string; session?: SavedSession; label: string };

/** A new forward in a tab, or a saved tunnel with a connection of its own. */
export function TunnelEditor({ draft, tunnels, sessions, onStart, onSave, onClose }: {
  draft: TunnelDraft;
  tunnels: SavedTunnel[];
  sessions: SavedSession[];
  onStart: (terminalId: string, forward: PortForward, keepIn?: SavedSession) => Promise<void>;
  onSave: (tunnel: SavedTunnel) => Promise<void>;
  onClose: () => void;
}) {
  const tab = "terminalId" in draft ? draft : null;
  const saved = "saved" in draft ? draft.saved : null;
  const ssh = sessions.filter(({ protocol }) => protocol === "SSH").sort((a, b) => a.name.localeCompare(b.name));
  const [forward, setForward] = useState<PortForward>(saved?.forward ?? newForward());
  const [session, setSession] = useState(saved?.session ?? ssh[0]?.id ?? "");
  const [group, setGroup] = useState(saved?.group ?? "");
  const [startWithApp, setStartWithApp] = useState(saved?.startWithApp ?? false);
  const [reconnects, setReconnects] = useState(saved?.reconnects ?? 5);
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = cleanForward(forward);
  const clash = samePort(clean, tunnels.filter(({ id }) => id !== saved?.id));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (tab) await onStart(tab.terminalId, clean, keep ? tab.session : undefined);
      else await onSave({ id: saved?.id ?? crypto.randomUUID(), ...group.trim() && { group: group.trim() }, session, ...startWithApp && { startWithApp }, reconnects, forward: clean });
      onClose();
    } catch (failure) {
      setError(String(failure));
      setBusy(false);
    }
  };
  const title = tab ? t("New port forward") : saved ? t("Edit tunnel") : t("New saved tunnel");
  return <Modal labelledBy="tunnel-editor-title" onClose={() => { if (!busy) onClose(); }}>
    <form className="quick-connect" onSubmit={(event) => void submit(event)}>
      <div className="quick-connect-heading"><div><h2 id="tunnel-editor-title">{title}</h2><p>{tab ? t("Uses the connection of “{label}” and ends with it.", { label: tab.label }) : t("Signs in like the session you choose, and runs without a tab.")}</p></div><button type="button" className="icon-button" aria-label={t("Close")} disabled={busy} onClick={onClose}><X size={17} /></button></div>
      <div className="quick-connect-grid tunnel-fields">
        {!tab && <>
          <label>{t("Through the session")}<select required data-initial-focus value={session} onChange={(event) => setSession(event.target.value)}>
            {!ssh.some(({ id }) => id === session) && <option value="">{saved ? t("Deleted session") : t("Save an SSH session first")}</option>}
            {ssh.map(({ id, name, folder }) => <option key={id} value={id}>{folder ? `${name} · ${folder}` : name}</option>)}
          </select></label>
          <label>{t("Group")} <span className="optional">{t("optional")}</span><input maxLength={128} list="tunnel-groups" value={group} onChange={(event) => setGroup(event.target.value)} /><datalist id="tunnel-groups">{[...new Set(tunnels.flatMap((tunnel) => tunnel.group ?? []))].map((name) => <option key={name} value={name} />)}</datalist></label>
        </>}
        <ForwardFields forward={forward} onChange={setForward} />
        {clash && <p className="forward-exposed quick-connect-wide">{t("“{name}” uses the same port. Only one of them can run at a time.", { name: clash.forward.name || t("Port {bindport}", { bindport: clash.forward.bind_port }) })}</p>}
        {tab?.session && <label className="quick-connect-wide quick-connect-check-row"><input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} /><span>{t("Keep it in “{name}”", { name: tab.session.name })} <small>{t("and start it with the session")}</small></span></label>}
        {!tab && <>
          <label className="quick-connect-check-row"><input type="checkbox" checked={startWithApp} onChange={(event) => setStartWithApp(event.target.checked)} /><span>{t("Start with MobaRust")}</span></label>
          <label>{t("Tries after a lost connection")}<NumberInput min={0} max={10} value={reconnects} onChange={setReconnects} /></label>
        </>}
      </div>
      {error && <p role="alert" className="connect-error-inline">{error}</p>}
      <div className="quick-connect-footer"><span>{tab ? "" : t("Holds no password.")}</span><div><button type="button" className="outline-button" disabled={busy} onClick={onClose}>{t("Cancel")}</button><button type="submit" className="primary-button" disabled={busy}>{busy ? t("One moment…") : tab ? t("Start") : t("Save")}</button></div></div>
    </form>
  </Modal>;
}
