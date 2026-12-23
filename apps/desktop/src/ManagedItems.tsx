import { useState } from "react";
import { Eye } from "lucide-react";
import { showSavedPassword } from "./credentials";
import { onEnter } from "./keys";

export type ManagedItem = { credentialId: string; name: string; username: string | null; folder: string | null; shared?: boolean };

const PAGE = 50;

/** The logins of one password manager. Passwords are not part of the list. */
export function ManagedItems({ manager, items, onPick }: { manager: string; items: ManagedItem[]; onPick?: (item: ManagedItem) => void }) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wanted = query.trim().toLowerCase();
  const found = items.filter(({ name, username, folder }) => `${folder ?? ""} ${name} ${username ?? ""}`.toLowerCase().includes(wanted));

  const show = async (item: ManagedItem) => {
    setBusy(true);
    setError(null);
    try { await showSavedPassword(item.credentialId); } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };

  return <>
    {error && <div className="connect-error-inline" role="alert">{error}</div>}
    <input type="search" aria-label={`Search ${manager}`} placeholder="Search by name, user or folder" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={onEnter()} />
    {found.length === 0 ? <p>{items.length ? "Nothing matches." : "There are no logins here."}</p> : <ul>{found.slice(0, PAGE).map((item) => <li key={item.credentialId}>
      <div><strong>{item.name}</strong><small>{[item.username, item.folder, item.shared && "Shared"].filter(Boolean).join(" · ")}</small></div>
      <button type="button" className="icon-button" title="Show password" aria-label={`Show the password of ${item.name}`} disabled={busy} onClick={() => void show(item)}><Eye size={14} /></button>
      {onPick && <button type="button" className="outline-button" onClick={() => onPick(item)}>Use</button>}
    </li>)}</ul>}
    {found.length > PAGE && <p>{`${found.length - PAGE} more. Search to narrow the list.`}</p>}
  </>;
}
