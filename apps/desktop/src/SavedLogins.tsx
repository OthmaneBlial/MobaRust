import { useContext, useState } from "react";
import { Eye, Pencil, Plus, Trash2 } from "lucide-react";
import { showSavedPassword } from "./credentials";
import { onEnter } from "./keys";
import type { ManagedItem } from "./ManagedItems";
import { forgetPassword, loginReference, SavedLoginsContext, sessionsUsing, storePassword, type SavedLogin } from "./saved-logins";
import { confirmAction } from "./text-prompt";
import { t, tn } from "./i18n.ts";

/** Sits inside other forms, so nothing here may be a form or a submit button. */
export function SavedLogins({ onPick }: { onPick?: (item: ManagedItem) => void }) {
  const { logins, sessions, save } = useContext(SavedLoginsContext);
  const [draft, setDraft] = useState<SavedLogin | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const known = draft !== null && logins.some((login) => login.id === draft.id);
  const complete = draft?.name.trim() && draft.username.trim() && (known || password);

  const act = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await step(); } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const edit = (login: SavedLogin) => { setPassword(""); setError(null); setDraft(login); };
  const keep = () => {
    if (busy || !draft || !complete) return;
    const login = { id: draft.id, name: draft.name.trim(), username: draft.username.trim() };
    const secret = password;
    void act(async () => {
      if (secret) await storePassword(loginReference(login.id), secret, !known);
      try {
        await save(known ? logins.map((entry) => entry.id === login.id ? login : entry) : [...logins, login], login);
      } catch (reason) {
        if (!known) await forgetPassword(loginReference(login.id)).catch(() => undefined);
        throw reason;
      }
      setPassword("");
      setDraft(null);
      if (!known) onPick?.(asItem(login));
    });
  };
  const remove = (login: SavedLogin) => void act(async () => {
    const using = sessionsUsing(sessions, login.id);
    const names = using.slice(0, 10).map(({ name }) => name).join(", ");
    const question = using.length ? tn(using.length, "1 session uses “{name}” and cannot sign in without it: {names}{what}.", "{n} sessions use “{name}” and cannot sign in without it: {names}{what}.", { name: login.name, names, what: using.length > 10 ? ", …" : "" }) : t("No session uses “{name}”. Its password is deleted too.", { name: login.name });
    if (!await confirmAction(question, t("Delete this login?"), t("Delete login"))) return;
    await forgetPassword(loginReference(login.id));
    await save(logins.filter(({ id }) => id !== login.id));
  });

  return <section className="bitwarden-panel" aria-label={t("Saved logins")} aria-busy={busy}>
    <header><strong>{t("Saved logins")}</strong><span>{t("One login for many sessions. A change applies to all of them.")}</span>
      {!draft && <button type="button" className="outline-button" onClick={() => edit({ id: crypto.randomUUID(), name: "", username: "" })}><Plus size={14} /> {t("New login")}</button>}
    </header>
    {error && <div className="connect-error-inline" role="alert">{error}</div>}
    {draft ? <>
      <label>{t("Name")}<input value={draft.name} maxLength={100} placeholder={t("Company servers")} autoComplete="off" disabled={busy} onChange={(event) => setDraft({ ...draft, name: event.target.value })} onKeyDown={onEnter(keep)} /></label>
      <label>{t("User name")}<input value={draft.username} maxLength={200} placeholder="ops" autoComplete="off" spellCheck={false} disabled={busy} onChange={(event) => setDraft({ ...draft, username: event.target.value })} onKeyDown={onEnter(keep)} /></label>
      <label>{t("Password")}<input type="password" value={password} placeholder={known ? t("Leave empty to keep the saved one") : ""} autoComplete="new-password" disabled={busy} onChange={(event) => setPassword(event.target.value)} onKeyDown={onEnter(keep)} /></label>
      <div className="bitwarden-unlock"><button type="button" className="outline-button" disabled={busy} onClick={() => { setPassword(""); setDraft(null); }}>{t("Cancel")}</button><button type="button" className="primary-button" disabled={busy || !complete} onClick={keep}>{busy ? t("Saving…") : t("Save login")}</button></div>
    </> : logins.length === 0 ? <p>{t("There are no saved logins yet.")}</p> : <ul>{logins.map((login) => {
      const using = sessionsUsing(sessions, login.id);
      return <li key={login.id}>
        <div title={using.map(({ name }) => name).join(", ")}><strong>{login.name}</strong><small>{login.username} · {using.length === 0 ? t("not used") : using.length <= 3 ? using.map(({ name }) => name).join(", ") : t("{count} sessions", { count: using.length })}</small></div>
        <button type="button" className="icon-button" title={t("Show password")} aria-label={t("Show the password of {name}", { name: login.name })} disabled={busy} onClick={() => void act(() => showSavedPassword(loginReference(login.id)))}><Eye size={14} /></button>
        <button type="button" className="icon-button" title={t("Edit")} aria-label={t("Edit {name}", { name: login.name })} disabled={busy} onClick={() => edit(login)}><Pencil size={14} /></button>
        <button type="button" className="icon-button" title={t("Delete")} aria-label={t("Delete {name}", { name: login.name })} disabled={busy} onClick={() => remove(login)}><Trash2 size={14} /></button>
        {onPick && <button type="button" className="outline-button" onClick={() => onPick(asItem(login))}>{t("Use")}</button>}
      </li>;
    })}</ul>}
  </section>;
}

function asItem({ id, name, username }: SavedLogin): ManagedItem {
  return { credentialId: loginReference(id), name, username, folder: null };
}
