import { useState } from "react";
import { Copy, Pencil, Save, Trash2, X } from "lucide-react";
import { Modal } from "./Modal";
import { confirmAction, promptText } from "./text-prompt";
import type { Workspace } from "./workspaces";
import { t, tn } from "./i18n.ts";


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
      setError(t("The workspace could not be saved: {failure}", { failure: String(failure) }));
      return false;
    }
  };
  const change = (id: string, part: Partial<Workspace>) => save(workspaces.map((workspace) => workspace.id === id ? { ...workspace, ...part } : workspace));
  const add = async () => {
    const workspace = onCapture(name.trim(), cold);
    if (workspace.tabs.length === 0) return setError(t("None of the open tabs can be saved. Save their sessions first."));
    if (await save([...workspaces, workspace], workspace.id)) setName("");
  };
  const update = async (workspace: Workspace) => {
    const { tabs, splits, active } = onCapture(workspace.name, Boolean(workspace.cold));
    if (tabs.length === 0) return setError(t("None of the open tabs can be saved. Save their sessions first."));
    if (await confirmAction(tn(tabs.length, "“{name}” gets the {count} that is open now. Its saved tabs are replaced.", "“{name}” gets the {count} that are open now. Its saved tabs are replaced.", { name: workspace.name, count: tn(tabs.length, "{n} tab", "{n} tabs") }), t("Replace the saved tabs?"), t("Replace"))) await save(workspaces.map((item) => item.id === workspace.id ? { ...item, tabs, splits, active } : item), workspace.id);
  };
  const rename = async (workspace: Workspace) => {
    const next = (await promptText(t("Name of the workspace"), workspace.name))?.trim();
    if (next) await change(workspace.id, { name: next });
  };
  return <Modal labelledBy="workspaces-title" onClose={onClose}>
    <section className="import-dialog workspaces">
      <header className="import-dialog-header">
        <div><h2 id="workspaces-title">{t("Workspaces")}</h2><p>{t("A workspace remembers tabs, splits, names and local folders. It names saved sessions and holds no passwords.")}</p></div>
        <button type="button" className="icon-button" aria-label={t("Close")} onClick={onClose}><X size={16} /></button>
      </header>
      {workspaces.length === 0 ? <p className="workspaces-empty">{t("No workspace yet. Arrange your tabs, then save them below.")}</p> : <ul className="workspace-list">{workspaces.map((workspace) => <li key={workspace.id}>
        <div><strong>{workspace.name}</strong><small>{[tn(workspace.tabs.length, "{n} tab", "{n} tabs"), workspace.splits?.length ? tn(workspace.splits.length, "{n} split", "{n} splits") : null, workspace.cold ? t("connects on demand") : null, workspace.id === currentId ? t("open now") : null].filter(Boolean).join(" · ")}</small></div>
        <button type="button" className="primary-button" onClick={() => onOpen(workspace, { closeOthers, template: false })}>{t("Open")}</button>
        <button type="button" className="outline-button" title={t("Open the same tabs without changing this workspace later")} onClick={() => onOpen(workspace, { closeOthers, template: true })}>{t("As template")}</button>
        <button type="button" className="icon-button" aria-label={t("Save the open tabs in {name}", { name: workspace.name })} title={t("Save the open tabs here")} disabled={openTabs === 0} onClick={() => void update(workspace)}><Save size={14} /></button>
        <button type="button" className="icon-button" aria-label={t("Rename {name}", { name: workspace.name })} title={t("Rename")} onClick={() => void rename(workspace)}><Pencil size={14} /></button>
        <button type="button" className="icon-button" aria-label={t("Duplicate {name}", { name: workspace.name })} title={t("Duplicate")} onClick={() => void save([...workspaces, { ...workspace, id: crypto.randomUUID(), name: `${workspace.name} (copy)`.slice(0, 100) }])}><Copy size={14} /></button>
        <button type="button" className="icon-button danger" aria-label={t("Delete {name}", { name: workspace.name })} title={t("Delete")} onClick={() => void confirmAction(t("Delete the workspace “{name}”? Its sessions stay.", { name: workspace.name }), t("Delete workspace?"), t("Delete")).then((yes) => yes && save(workspaces.filter(({ id }) => id !== workspace.id)))}><Trash2 size={14} /></button>
        <label><input type="checkbox" checked={workspace.cold ?? false} onChange={(event) => void change(workspace.id, { cold: event.target.checked || undefined })} /> {t("Connect each tab only on demand")}</label>
      </li>)}</ul>}
      {workspaces.length > 0 && <label className="workspaces-close"><input type="checkbox" checked={closeOthers} onChange={(event) => setCloseOthers(event.target.checked)} /> {t("Close the open tabs first")} <small>{t("pinned tabs stay")}</small></label>}
      <form className="workspace-new" onSubmit={(event) => { event.preventDefault(); if (name.trim()) void add(); }}>
        <label>{t("Save the open tabs as")}<input data-initial-focus value={name} maxLength={100} onChange={(event) => setName(event.target.value)} placeholder={t("Name of the workspace")} /></label>
        <label className="workspaces-close"><input type="checkbox" checked={cold} onChange={(event) => setCold(event.target.checked)} /> {t("Connect each tab only on demand")}</label>
        <button type="submit" className="primary-button" disabled={!name.trim() || openTabs === 0}>{t("Save")}</button>
      </form>
      {error && <div className="connect-error" role="alert"><span>{error}</span></div>}
    </section>
  </Modal>;
}
