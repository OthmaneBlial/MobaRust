import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AlertTriangle, FileUp, LoaderCircle, X } from "lucide-react";
import { Modal } from "./Modal";

type ImportedSession = {
  id: string;
  name: string;
  protocol: string;
  hostname: string;
  port: number;
  username?: string | null;
  folder?: string | null;
  auth?: { kind: string; keyRef?: string };
  jump_host_profiles?: { host: string }[];
  serial_profile?: { device: string; baud_rate: number } | null;
} & Record<string, unknown>;
type Candidate = { session: ImportedSession; duplicateOf: string | null };
type Preview = { candidates: Candidate[]; skipped: string[]; warnings: string[] };
type Action = "add" | "replace" | "skip";
type ImportReport = { importedCount: number; skipped: string[] };

const MAX_BYTES = 4 * 1024 * 1024;

export function SessionImportDialog({ onClose, onImported }: { onClose: () => void; onImported: (message: string) => void }) {
  const [fileName, setFileName] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [actions, setActions] = useState<Action[]>([]);
  const [visibleSkipped, setVisibleSkipped] = useState(100);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [path, setPath] = useState("");

  const choose = async (files: File[]) => {
    if (files.length === 0) return;
    if (files.some((file) => file.size > MAX_BYTES)) return setError("This file is larger than 4 MiB. Export only the sessions you need.");
    await show(files.length === 1 ? files[0].name : `${files.length} files`, async () => invoke<Preview>("session_preview_import", {
      files: await Promise.all(files.map(async (file) => ({ path: file.webkitRelativePath || file.name, bytes: Array.from(new Uint8Array(await file.arrayBuffer())) }))),
    }));
  };
  const show = async (name: string, read: () => Promise<Preview>) => {
    setError(null);
    setPreview(null);
    setVisibleSkipped(100);
    setBusy(true);
    try {
      const result = await read();
      setFileName(name);
      setPreview(result);
      setActions(result.candidates.map((candidate) => candidate.duplicateOf ? "skip" : "add"));
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  const setAllDuplicates = (action: Action) => setActions((current) => current.map((value, index) => preview?.candidates[index].duplicateOf ? action : value));

  const apply = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    try {
      const decisions = preview.candidates.map((candidate, index) => ({ session: candidate.session, action: actions[index], replaceId: actions[index] === "replace" ? candidate.duplicateOf : null }));
      const report = await invoke<ImportReport>("session_apply_import", { decisions });
      const skipped = preview.skipped.length + report.skipped.length;
      onImported(`Imported ${report.importedCount} session${report.importedCount === 1 ? "" : "s"}${skipped ? ` · ${skipped} skipped` : ""}. Check the session notes for settings to review.`);
      onClose();
    } catch (failure) {
      setError(`Import failed; your existing sessions were not changed. ${String(failure)}`);
    } finally {
      setBusy(false);
    }
  };

  const counts = { add: actions.filter((a) => a === "add").length, replace: actions.filter((a) => a === "replace").length, skip: actions.filter((a) => a === "skip").length };
  const duplicates = preview?.candidates.filter((candidate) => candidate.duplicateOf).length ?? 0;

  return <Modal labelledBy="session-import-title" onClose={() => { if (!busy) onClose(); }}>
    <section className="import-dialog">
      <header className="import-dialog-header">
        <div><h2 id="session-import-title">Import sessions</h2><p>You see everything before it is saved. Passwords are counted, never read.</p></div>
        <button type="button" className="icon-button" aria-label="Close import" onClick={onClose} disabled={busy}><X size={16} /></button>
      </header>
      <label className="import-file-picker">
        <FileUp size={16} />
        <span>{fileName ?? "Choose files…"}</span>
        <input type="file" multiple data-initial-focus onChange={(event) => void choose([...event.target.files ?? []])} disabled={busy} />
      </label>
      <form className="import-path" onSubmit={(event) => { event.preventDefault(); if (path.trim() && !busy) void show(path.trim(), () => invoke<Preview>("session_preview_import_path", { path })); }}>
        <label>Or a file or folder on this computer<input value={path} onChange={(event) => setPath(event.target.value)} placeholder="~/.putty/sessions" spellCheck={false} /></label>
        <button type="submit" className="outline-button" disabled={busy || !path.trim()}>Read</button>
      </form>
      {!preview && <ul className="import-formats">
        <li><strong>MobaXterm</strong> <code>.mxtsessions</code>, <code>.moba</code> or <code>MobaXterm.ini</code></li>
        <li><strong>PuTTY</strong> a <code>.reg</code> export, or the folder <code>~/.putty/sessions</code></li>
        <li><strong>SecureCRT</strong> an <code>.xml</code> export, or the folder <code>Config/Sessions</code></li>
        <li><strong>CSV</strong> with a first line that names the columns, for example <code>name,host,port,username,folder</code></li>
      </ul>}
      {busy && <p className="import-status"><LoaderCircle className="spin" size={14} /> Working…</p>}
      {error && <div className="connect-error" role="alert"><span>{error}</span></div>}
      {preview && <>
        {preview.warnings.length > 0 && <ul className="import-warnings">{preview.warnings.map((warning) => <li key={warning}><AlertTriangle size={13} /> {warning}</li>)}</ul>}
        <div className="import-summary">
          <span>{preview.candidates.length} session{preview.candidates.length === 1 ? "" : "s"} found</span>
          {duplicates > 0 && <span>{duplicates} duplicate{duplicates === 1 ? "" : "s"} · <button type="button" className="link-button" onClick={() => setAllDuplicates("skip")}>skip all</button> · <button type="button" className="link-button" onClick={() => setAllDuplicates("replace")}>replace all</button> · <button type="button" className="link-button" onClick={() => setAllDuplicates("add")}>keep both</button></span>}
        </div>
        {preview.candidates.length > 0 && <div className="import-table-wrap"><table className="import-table">
          <thead><tr><th>Folder</th><th>Name</th><th>Target</th><th>Action</th></tr></thead>
          <tbody>{preview.candidates.map(({ session, duplicateOf }, index) => {
            const host = session.hostname.includes(":") && !session.hostname.startsWith("[")
              ? `[${session.hostname}]` : session.hostname;
            const login = session.username ? `${session.username}@` : "";
            const serial = session.serial_profile;
            const target = serial ? `${serial.device} · ${serial.baud_rate} baud` : `${login}${host}:${session.port}`;
            const protocol = session.protocol === "TELNET" ? "Telnet · unencrypted"
              : ["RDP", "VNC"].includes(session.protocol) ? `${session.protocol} · experimental` : session.protocol;
            return <tr key={session.id}>
              <td>{session.folder}</td>
              <td>{session.name}{duplicateOf && <small className="import-duplicate">duplicate</small>}</td>
              <td>
                <code>{target}</code>
                <small className="import-duplicate">{protocol}</small>
                {["SSH", "RDP"].includes(session.protocol) && !session.username && <small className="import-duplicate">no user</small>}
                {!!session.jump_host_profiles?.length && <small className="import-duplicate">via {session.jump_host_profiles.map((jump) => jump.host).join(" → ")}</small>}
                {session.auth?.kind === "privateKey" && <small className="import-duplicate">key {session.auth.keyRef}</small>}
              </td>
              <td><select aria-label={`Import action for ${session.name}`} value={actions[index]} onChange={(event) => { const value = event.target.value as Action; setActions((current) => current.map((item, itemIndex) => itemIndex === index ? value : item)); }}>
                <option value="add">{duplicateOf ? "Keep both" : "Add"}</option>
                {duplicateOf && <option value="replace">Replace existing</option>}
                <option value="skip">Skip</option>
              </select></td>
            </tr>;
          })}</tbody>
        </table></div>}
        {preview.skipped.length > 0 && <details className="import-skipped">
          <summary>{preview.skipped.length} {preview.skipped.length === 1 ? "entry" : "entries"} not imported</summary>
          <ul>{preview.skipped.slice(0, visibleSkipped).map((item, index) => <li key={`${index}:${item}`}>{item}</li>)}</ul>
          {preview.skipped.length > visibleSkipped && <button type="button" className="link-button" onClick={() => setVisibleSkipped((count) => count + 100)}>Show more</button>}
        </details>}
      </>}
      <footer className="import-dialog-footer">
        <button type="button" className="outline-button" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="primary-button" onClick={() => void apply()} disabled={busy || !preview || counts.add + counts.replace === 0}>Import {counts.add + counts.replace > 0 ? `${counts.add + counts.replace} session${counts.add + counts.replace === 1 ? "" : "s"}` : ""}</button>
      </footer>
    </section>
  </Modal>;
}
