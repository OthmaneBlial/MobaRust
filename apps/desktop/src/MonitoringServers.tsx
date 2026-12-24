import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Plus, Trash2 } from "lucide-react";
import { Problems, SourceCounts, type MonitoringSource } from "./monitoring-results";
import { t } from "./i18n.ts";

export type MonitoringServer = { id: string; kind: "splunk" | "prtg"; url: string };
type Reading = { source?: MonitoringSource; error?: string };

const KINDS = { splunk: { name: "Splunk", example: "https://splunk.example.com:8089" }, prtg: { name: "PRTG", example: "https://prtg.example.com" } };

/** Results from central servers. `refresh` changes when the monitor wants them read again. */
export function MonitoringServers({ servers, refresh, onChange }: { servers: MonitoringServer[]; refresh: number; onChange: (servers: MonitoringServer[]) => Promise<void> }) {
  const [readings, setReadings] = useState<Record<string, Reading>>({});
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<MonitoringServer["kind"]>("splunk");
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const openRef = useRef(true);
  useEffect(() => {
    openRef.current = true;
    return () => { openRef.current = false; };
  }, []);

  const read = useCallback(async (server: MonitoringServer) => {
    const reading: Reading = await invoke<MonitoringSource>("monitoring_server_read", { server }).then((source) => ({ source }), (reason) => ({ error: String(reason) }));
    if (openRef.current) setReadings((current) => ({ ...current, [server.id]: reading }));
  }, []);
  useEffect(() => { servers.forEach((server) => void read(server)); }, [read, refresh, servers]);

  const act = async (step: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await step(); } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  };
  const forgetKey = (id: string) => invoke("vault_delete", { payload: { credentialId: `monitoring.${id}` } });
  const add = (event: FormEvent) => {
    event.preventDefault();
    const server = { id: crypto.randomUUID(), kind, url: url.trim().replace(/\/+$/, "") };
    const secret = key.trim();
    setKey("");
    void act(async () => {
      await invoke("vault_put", { payload: { credentialId: `monitoring.${server.id}`, secret } });
      try {
        await onChange([...servers, server]);
      } catch (reason) {
        await forgetKey(server.id).catch(() => undefined);
        throw reason;
      }
      setUrl("");
      setAdding(false);
    });
  };
  const remove = ({ id }: MonitoringServer) => void act(async () => {
    await forgetKey(id);
    await onChange(servers.filter((server) => server.id !== id));
  });

  return <section className="monitoring-servers" aria-label={t("Monitoring servers")}>
    <header><div><strong>{t("Monitoring servers")}</strong><p>{t("Alerts from your own Splunk or PRTG server, for all machines it watches.")}</p></div>
      {!adding && <button type="button" className="outline-button" onClick={() => { setError(null); setAdding(true); }}><Plus size={14} /> {t("Add server")}</button>}</header>
    {adding && <form onSubmit={add}>
      <label>{t("Type")}<select value={kind} onChange={(event) => setKind(event.target.value as MonitoringServer["kind"])}>{Object.entries(KINDS).map(([value, { name }]) => <option key={value} value={value}>{name}</option>)}</select></label>
      <label>{t("Address")}<input type="url" required pattern="https://.*" title={t("An address that starts with https://")} placeholder={KINDS[kind].example} value={url} onChange={(event) => setUrl(event.target.value)} /></label>
      <label>{kind === "splunk" ? t("Authentication token") : t("API key")}<input type="password" required autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} /></label>
      <div><button type="button" className="outline-button" disabled={busy} onClick={() => { setKey(""); setAdding(false); }}>{t("Cancel")}</button><button type="submit" className="primary-button" disabled={busy}>{busy ? t("Saving…") : t("Add")}</button></div>
      <p>{t("A read-only key is enough. It is kept in this computer's credential store and sent only to this address.")}</p>
    </form>}
    {error && <div className="connect-error-inline" role="alert">{error}</div>}
    {servers.map((server) => {
      const { source, error: problem } = readings[server.id] ?? {};
      return <article key={server.id} className="monitor-card">
        <header><strong>{KINDS[server.kind].name}</strong><span title={server.url}>{server.url}</span>{source && <span className="monitor-checks"><SourceCounts source={source} /></span>}
          <button type="button" className="icon-button" title={t("Remove this server and its key")} aria-label={t("Remove {url}", { url: server.url })} disabled={busy} onClick={() => remove(server)}><Trash2 size={14} /></button></header>
        {problem ? <p className="monitor-problem">{problem}</p> : !source ? <p>{t("Reading…")}</p> : source.problems.length > 0 && <Problems source={source} />}
      </article>;
    })}
  </section>;
}
