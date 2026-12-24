import { useState } from "react";
import { X } from "lucide-react";
import { Modal } from "./Modal";
import type { SavedSession } from "./saved-session";
import { MAX_GRID } from "./tab-layouts";
import { t } from "./i18n.ts";

export type GroupChoice = { ids: string[]; /** All in one tab, side by side. */ split: boolean; /** Take the tabs that are open already. */ reuse: boolean; /** Get the broadcast window ready. */ broadcast: boolean };

export function GroupPicker({ title, sessions, preselect, openIds, concurrency, onClose, onOpen }: { title: string; sessions: SavedSession[]; preselect: boolean; openIds: ReadonlySet<string>; concurrency: number; onClose: () => void; onOpen: (choice: GroupChoice) => void }) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(preselect ? sessions.map(({ id }) => id) : []));
  const [filter, setFilter] = useState("");
  const [split, setSplit] = useState(false);
  const [reuse, setReuse] = useState(true);
  const [broadcast, setBroadcast] = useState(false);
  const query = filter.trim().toLowerCase();
  const shown = sessions.filter(({ name, hostname, folder }) => `${name} ${hostname} ${folder ?? ""}`.toLowerCase().includes(query));
  const toggle = (id: string) => setSelected((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const open = sessions.filter(({ id }) => selected.has(id) && openIds.has(id)).length;
  const tooMany = split && selected.size > MAX_GRID;
  return <Modal labelledBy="group-picker-title" onClose={onClose}>
    <form className="import-dialog group-picker" onSubmit={(event) => { event.preventDefault(); if (selected.size > 0 && !tooMany) onOpen({ ids: sessions.filter(({ id }) => selected.has(id)).map(({ id }) => id), split, reuse, broadcast }); }}>
      <header className="import-dialog-header">
        <h2 id="group-picker-title">{title}</h2>
        <button type="button" className="icon-button" aria-label={t("Close")} onClick={onClose}><X size={16} /></button>
      </header>
      {sessions.length > 8 && <input className="group-picker-filter" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t("Find by name, host or folder")} aria-label={t("Find sessions")} data-initial-focus={!preselect || undefined} />}
      <div className="import-summary"><span>{t("{size} of {count} selected · {concurrency} connect at a time", { size: selected.size, count: sessions.length, concurrency })}</span><span><button type="button" className="link-button" onClick={() => setSelected((current) => new Set([...current, ...shown.map(({ id }) => id)]))}>{t("Select all")}</button> · <button type="button" className="link-button" onClick={() => setSelected(new Set())}>{t("Select none")}</button></span></div>
      <ul className="group-picker-list">{shown.map((session) => <li key={session.id}><label><input type="checkbox" checked={selected.has(session.id)} onChange={() => toggle(session.id)} /> <span>{session.name}</span>{openIds.has(session.id) && <small>{t("open")}</small>} <code>{session.protocol === "LOCAL" ? t("local shell") : `${session.username ? `${session.username}@` : ""}${session.hostname}${session.port && session.port !== 22 ? `:${session.port}` : ""}`}</code></label></li>)}</ul>
      <div className="group-picker-options">
        <label><input type="checkbox" checked={split} onChange={(event) => setSplit(event.target.checked)} /> {t("Side by side in one tab")} <small>{t("up to {limit}", { limit: MAX_GRID })}</small></label>
        {open > 0 && <label><input type="checkbox" checked={reuse} onChange={(event) => setReuse(event.target.checked)} /> {t("Use the {open} already open", { open })} <small>{t("otherwise they connect a second time")}</small></label>}
        <label><input type="checkbox" checked={broadcast} onChange={(event) => setBroadcast(event.target.checked)} /> {t("Get broadcast ready")} <small>{t("nothing is sent before you start it")}</small></label>
      </div>
      <footer className="import-dialog-footer">
        {tooMany && <span role="alert">{t("Choose at most {limit} for one tab.", { limit: MAX_GRID })}</span>}
        <button type="button" className="outline-button" onClick={onClose}>{t("Cancel")}</button>
        <button type="submit" className="primary-button" data-initial-focus={preselect || undefined} disabled={selected.size === 0 || tooMany}>{t("Open {size}", { size: selected.size })}</button>
      </footer>
    </form>
  </Modal>;
}
