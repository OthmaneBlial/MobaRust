import { type FormEvent, useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Copy, KeyRound, Lock, LockOpen, RefreshCw, X } from "lucide-react";
import { copyText } from "./clipboard";
import { DialogSections } from "./DialogSections";
import { KnownHosts } from "./KnownHosts";
import { Modal } from "./Modal";
import { describeCertificate, freeKeyName, type KeyFacts, type KeyFile, NEW_KEY_KINDS, type NewKeyKind } from "./ssh-keys";
import { t, tn } from "./i18n.ts";

type Server = { label: string; sessionId: string };
type Say = (text: string, failed?: boolean) => void;

const kindOf = ({ algorithm, bits }: KeyFacts) => algorithm.startsWith("Ed25519") || bits === null ? algorithm : `${algorithm} ${bits}`;

function KeyActions({ facts, servers, say }: { facts: KeyFacts; servers: Server[]; say: Say }) {
  const [server, setServer] = useState("");
  const [busy, setBusy] = useState(false);
  const target = servers.find(({ sessionId }) => sessionId === server) ?? servers[0];
  const install = async () => {
    if (!target) return;
    setBusy(true);
    try {
      const added = await invoke<boolean>("ssh_key_install", { terminalId: target.sessionId, publicKey: facts.publicKey });
      say(added ? t("The key is now on {label}.", { label: target.label }) : t("{label} already has this key.", { label: target.label }));
    } catch (reason) { say(String(reason), true); } finally { setBusy(false); }
  };
  return <div className="key-actions">
    <button type="button" className="outline-button" onClick={() => void copyText(facts.publicKey).then(() => say(t("Public key copied.")), (reason) => say(String(reason), true))}><Copy size={13} /> {t("Copy public key")}</button>
    {target ? <>
      <label><span className="visually-hidden">{t("Server")}</span><select value={target.sessionId} onChange={(event) => setServer(event.target.value)}>{servers.map(({ sessionId, label }) => <option key={sessionId} value={sessionId}>{label}</option>)}</select></label>
      <button type="button" className="outline-button" disabled={busy} title={t("Adds one line to ~/.ssh/authorized_keys of the user who is signed in")} onClick={() => void install()}><KeyRound size={13} /> {busy ? t("Adding…") : t("Add to this server")}</button>
    </> : <small>{t("Connect to a server to add the key there.")}</small>}
  </div>;
}

function KeyRow({ name, facts, encrypted, certificate, servers, say }: { name: string; facts: KeyFacts | null; encrypted?: boolean | null; certificate?: KeyFile["certificate"]; servers: Server[]; say: Say }) {
  return <li><details className="key-row">
    <summary>
      <strong>{name}</strong>
      <span>{facts ? kindOf(facts) : t("Unknown type")}</span>
      {encrypted !== undefined && <span className="key-lock">{encrypted === null ? t("public key only") : encrypted ? <><Lock size={11} /> {t("passphrase")}</> : <><LockOpen size={11} /> {t("no passphrase")}</>}</span>}
      {facts?.comment && facts.comment !== name && <small>{facts.comment}</small>}
    </summary>
    {facts ? <>
      <dl><dt>SHA-256</dt><dd>{facts.sha256.replace("SHA256:", "")}</dd><dt>MD5</dt><dd>{facts.md5.replace("MD5:", "")}</dd></dl>
      {certificate && <p className={certificate.state === "valid" ? undefined : "key-problem"}>{describeCertificate(certificate)}</p>}
      <KeyActions facts={facts} servers={servers} say={say} />
    </> : <p>{t("The passphrase hides the rest, and there is no .pub file next to this key.")}</p>}
  </details></li>;
}

function NewKeyForm({ taken, folder, onCreated, say }: { taken: string[]; folder: string; onCreated: (key: KeyFile) => void; say: Say }) {
  const [kind, setKind] = useState<NewKeyKind>("ed25519");
  const [typedName, setTypedName] = useState<string>();
  const [comment, setComment] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const name = typedName ?? freeKeyName(kind, taken);
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (passphrase !== again) { say(t("The two passphrases are not the same."), true); return; }
    setBusy(true);
    try {
      const key = await invoke<KeyFile>("ssh_key_create", { payload: { name, kind, comment, passphrase } });
      setTypedName(undefined);
      onCreated(key);
      say(t("{name} is ready.", { name: key.name }));
    } catch (reason) { say(String(reason), true); } finally {
      setPassphrase("");
      setAgain("");
      setBusy(false);
    }
  };
  return <form className="session-editor-grid" onSubmit={(event) => void create(event)}>
    <label className="quick-connect-wide">{t("Type")}
      <select value={kind} onChange={(event) => setKind(event.target.value as NewKeyKind)}>{NEW_KEY_KINDS.map((entry) => <option key={entry.kind} value={entry.kind}>{entry.label}</option>)}</select>
    </label>
    <label>{t("File name")}
      <input required maxLength={100} autoCapitalize="off" spellCheck={false} value={name} onChange={(event) => setTypedName(event.target.value)} />
      <small>{t("In {folder}. An existing file is never replaced.", { folder: folder || t("the .ssh folder") })}</small>
    </label>
    <label>{t("Comment")} <span className="optional">{t("optional")}</span>
      <input maxLength={500} value={comment} onChange={(event) => setComment(event.target.value)} placeholder={t("Laptop of Ana")} />
      <small>{t("Tells you on the server whose key it is.")}</small>
    </label>
    <label>{t("Passphrase")}
      <input type="password" autoComplete="new-password" value={passphrase} onChange={(event) => setPassphrase(event.target.value)} />
      <small>{passphrase ? t("MobaRust does not save it.") : t("Without one, anyone who copies the file can use the key.")}</small>
    </label>
    <label>{t("Repeat the passphrase")}
      <input type="password" autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} />
    </label>
    <div className="quick-connect-wide"><button type="submit" className="primary-button" disabled={busy}><KeyRound size={14} /> {busy ? t("Creating…") : t("Create key")}</button></div>
  </form>;
}

export function KeyManager({ servers, onClose }: { servers: Server[]; onClose: () => void }) {
  const [found, setFound] = useState<{ folder: string; keys: KeyFile[] }>();
  const [agentKeys, setAgentKeys] = useState<KeyFacts[]>();
  const [message, setMessage] = useState<{ text: string; failed: boolean }>();
  const say = useCallback<Say>((text, failed = false) => setMessage({ text, failed }), []);
  const load = useCallback(() => {
    invoke<{ folder: string; keys: KeyFile[] }>("ssh_keys_list").then(setFound, (reason) => setMessage({ text: String(reason), failed: true }));
  }, []);
  useEffect(load, [load]);
  const askAgent = () => {
    setMessage(undefined);
    invoke<KeyFacts[]>("ssh_agent_keys").then(setAgentKeys, (reason) => { setAgentKeys(undefined); say(String(reason), true); });
  };

  const keys = <section className="key-page">
    <div className="key-page-heading"><p>{found ? tn(found.keys.length, "{n} key in {folder}", "{n} keys in {folder}", { folder: found.folder }) : t("Reading…")}</p><button type="button" className="outline-button" onClick={load}><RefreshCw size={13} /> {t("Refresh")}</button></div>
    <ul>{found?.keys.map((file) => <KeyRow key={file.path} name={file.name} facts={file.key} encrypted={file.encrypted} certificate={file.certificate} servers={servers} say={say} />)}</ul>
  </section>;
  const agent = <section className="key-page">
    <div className="key-page-heading"><p>{agentKeys ? tn(agentKeys.length, "The agent holds {n} key.", "The agent holds {n} keys.") : t("MobaRust asks the SSH agent of this computer only when you press the button.")}</p><button type="button" className="outline-button" onClick={askAgent}>{agentKeys ? <><RefreshCw size={13} /> {t("Refresh")}</> : t("Show agent keys")}</button></div>
    <ul>{agentKeys?.map((facts) => <KeyRow key={facts.sha256} name={facts.comment || facts.sha256} facts={facts} servers={servers} say={say} />)}</ul>
  </section>;

  return <Modal labelledBy="keys-title" onClose={onClose}><section className="settings-modal key-manager">
    <div className="session-editor-heading"><div><h2 id="keys-title">{t("SSH keys and known hosts")}</h2><p>{t("Private keys stay on this computer and are never shown here.")}</p></div><button type="button" className="icon-button" aria-label={t("Close SSH keys")} onClick={onClose}><X size={17} /></button></div>
    {message && <div className={message.failed ? "connect-error-inline" : "key-message"} role={message.failed ? "alert" : "status"}>{message.text}</div>}
    <DialogSections label={t("SSH key pages")} sections={[
      { id: "keys", label: t("Keys"), content: keys },
      { id: "new", label: t("New key"), content: <NewKeyForm taken={found?.keys.map(({ name }) => name) ?? []} folder={found?.folder ?? ""} say={say} onCreated={load} /> },
      { id: "agent", label: t("SSH agent"), content: agent },
      { id: "known", label: t("Known hosts"), content: <KnownHosts say={say} /> },
    ]} />
  </section></Modal>;
}
