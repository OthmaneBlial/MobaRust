import { useState } from "react";
import { Copy, Pencil, Save, Trash2, X } from "lucide-react";
import { Modal } from "./Modal";
import { confirmAction, promptText } from "./text-prompt";
import type { Workspace } from "./workspaces";

const count = (total: number, what: string) => `${total} ${what}${total === 1 ? "" : "s"}`;

export function WorkspacesDialog({ workspaces, currentId, openTabs, onCapture, onSave, onOpen, onClose }: {
  workspaces: Workspace[];
  /** The workspace that is open now. */
  currentId: string | null;
  openTabs: number;
  /** The open tabs as a new workspace; tells the user what cannot be saved. */
  onCapture: (name: string, cold: boolean) => Workspace;
  onSave: (workspaces: Workspace[], current?: string) => Promise<void>;
  /** A template opens the same tabs, but is not the current workspace afterwards. */
  onOpen: (workspace: Workspace, options: { closeOthers: boolean; template: boolean }) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [cold, setCold] = useState(false);
  const [closeOthers, setCloseOthers] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const save = async (next: Workspace[], current?: string) => {
    try {
      await onSave(next, current);
      setError(null);
      return true;
    } catch (failure) {
      setError(`The workspace could not be saved: ${String(failure)}`);
      return false;
    }
  };
  const change = (id: string, part: Partial<Workspace>) => save(workspaces.map((workspace) => workspace.id === id ? { ...workspace, ...part } : workspace));
  const add = async () => {
    const workspace = onCapture(name.trim(), cold);
    if (workspace.tabs.length === 0) return setError("None of the open tabs can be saved. Save their sessions first.");
    if (await save([...workspaces, workspace], workspace.id)) setName("");
  };
  const update = async (workspace: Workspace) => {
    const { tabs, splits, active } = onCapture(workspace.name, Boolean(workspace.cold));
    if (tabs.length === 0) return setError("None of the open tabs can be saved. Save their sessions first.");
    if (await confirmAction(`“${workspace.name}” gets the ${count(tabs.length, "tab")} that ${tabs.length === 1 ? "is" : "are"} open now. Its saved tabs are replaced.`, "Replace the saved tabs?", "Replace")) await save(workspaces.map((item) => item.id === workspace.id ? { ...item, tabs, splits, active } : item), workspace.id);
  };
  const rename = async (workspace: Workspace) => {
    const next = (await promptText("Name of the workspace", workspace.name))?.trim();
    if (next) await change(workspace.id, { name: next });
  };
  return <Modal labelledBy="workspaces-title" onClose={onClose}>
    <section className="import-dialog workspaces">
      <header className="import-dialog-header">
        <div><h2 id="workspaces-title">Workspaces</h2><p>A workspace remembers tabs, splits, names and local folders. It names saved sessions and holds no passwords.</p></div>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button>
      </header>
      {workspaces.length === 0 ? <p className="workspaces-empty">No workspace yet. Arrange your tabs, then save them below.</p> : <ul className="workspace-list">{workspaces.map((workspace) => <li key={workspace.id}>
        <div><strong>{workspace.name}</strong><small>{[count(workspace.tabs.length, "tab"), workspace.splits?.length ? count(workspace.splits.length, "split") : null, workspace.cold ? "connects on demand" : null, workspace.id === currentId ? "open now" : null].filter(Boolean).join(" · ")}</small></div>
        <button type="button" className="primary-button" onClick={() => onOpen(workspace, { closeOthers, template: false })}>Open</button>
        <button type="button" className="outline-button" title="Open the same tabs without changing this workspace later" onClick={() => onOpen(workspace, { closeOthers, template: true })}>As template</button>
        <button type="button" className="icon-button" aria-label={`Save the open tabs in ${workspace.name}`} title="Save the open tabs here" disabled={openTabs === 0} onClick={() => void update(workspace)}><Save size={14} /></button>
        <button type="button" className="icon-button" aria-label={`Rename ${workspace.name}`} title="Rename" onClick={() => void rename(workspace)}><Pencil size={14} /></button>
        <button type="button" className="icon-button" aria-label={`Duplicate ${workspace.name}`} title="Duplicate" onClick={() => void save([...workspaces, { ...workspace, id: crypto.randomUUID(), name: `${workspace.name} (copy)`.slice(0, 100) }])}><Copy size={14} /></button>
        <button type="button" className="icon-button danger" aria-label={`Delete ${workspace.name}`} title="Delete" onClick={() => void confirmAction(`Delete the workspace “${workspace.name}”? Its sessions stay.`, "Delete workspace?", "Delete").then((yes) => yes && save(workspaces.filter(({ id }) => id !== workspace.id)))}><Trash2 size={14} /></button>
        <label><input type="checkbox" checked={workspace.cold ?? false} onChange={(event) => void change(workspace.id, { cold: event.target.checked || undefined })} /> Connect each tab only on demand</label>
      </li>)}</ul>}
      {workspaces.length > 0 && <label className="workspaces-close"><input type="checkbox" checked={closeOthers} onChange={(event) => setCloseOthers(event.target.checked)} /> Close the open tabs first <small>pinned tabs stay</small></label>}
      <form className="workspace-new" onSubmit={(event) => { event.preventDefault(); if (name.trim()) void add(); }}>
        <label>Save the open tabs as<input data-initial-focus value={name} maxLength={100} onChange={(event) => setName(event.target.value)} placeholder="Name of the workspace" /></label>
        <label className="workspaces-close"><input type="checkbox" checked={cold} onChange={(event) => setCold(event.target.checked)} /> Connect each tab only on demand</label>
        <button type="submit" className="primary-button" disabled={!name.trim() || openTabs === 0}>Save</button>
      </form>
      {error && <div className="connect-error" role="alert"><span>{error}</span></div>}
    </section>
  </Modal>;
}
