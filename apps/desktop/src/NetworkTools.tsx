import { useState, type FormEvent, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subnetOf } from "./subnet";
import { readUiPref, writeUiPref } from "./workspace-layout";
import { t, tn } from "./i18n.ts";

type DnsRecord = { name: string; ttl: number; kind: string; value: string };
type Certificate = { subject: string; issuer: string; names: string[]; validFrom: number; validTo: number; serial: string; fingerprint: string; key: string; signature: string; authority: boolean };
type TlsReport = { protocol: string; cipher: string; problem: string | null; certificates: Certificate[] };
type Sleeper = { name: string; mac: string; address: string };

const KINDS = ["A", "AAAA", "PTR", "CNAME", "MX", "NS", "TXT", "SRV", "SOA", "CAA"];
const plain = { autoComplete: "off", autoCapitalize: "off", spellCheck: false };

/** Runs one question at a time and keeps its answer or its error. */
function useAsk<T>() {
  const [state, setState] = useState<{ busy: boolean; answer?: T; error?: string }>({ busy: false });
  const ask = async (question: () => Promise<T>) => {
    setState({ busy: true });
    try {
      setState({ busy: false, answer: await question() });
    } catch (error) {
      setState({ busy: false, error: String(error) });
    }
  };
  return { ...state, ask };
}

function Tool({ title, note, action, busy, error, onRun, children, result }: { title: string; note: string; action?: string; busy?: boolean; error?: string; onRun?: () => void; children: ReactNode; result?: ReactNode }) {
  return <form className="network-tool" aria-label={title} onSubmit={(event: FormEvent) => { event.preventDefault(); if (!busy) onRun?.(); }}>
    <h3>{title}</h3><p>{note}</p>
    <div className="network-tool-fields">{children}{action && <button type="submit" className="outline-button" disabled={busy}>{busy ? t("One moment…") : action}</button>}</div>
    {error && <p role="alert" className="connect-error-inline">{error}</p>}
    {result}
  </form>;
}

const Facts = ({ facts }: { facts: Array<[string, ReactNode] | false | undefined> }) => <dl className="network-facts">{facts.map((fact) => fact && <div key={fact[0]}><dt>{fact[0]}</dt><dd>{fact[1]}</dd></div>)}</dl>;

function DnsTool() {
  const [name, setName] = useState("");
  const [kind, setKind] = useState("A");
  const [server, setServer] = useState("");
  const { busy, answer, error, ask } = useAsk<DnsRecord[]>();
  // An address can only be asked for its name.
  const asked = /^[\d.]+$|:/.test(name.trim()) ? "PTR" : kind;
  return <Tool title={t("DNS records")} note={t("Asks the DNS server of this computer, or another one.")} action={t("Look up")} busy={busy} error={error} onRun={() => void ask(() => invoke("network_dns_records", { name: name.trim(), kind: asked, server: server.trim() || null }))}
    result={answer && (answer.length === 0 ? <p role="status">{t("No {asked} record.", { asked })}</p> : <table className="network-table"><thead><tr><th>{t("Name")}</th><th>TTL</th><th>{t("Type")}</th><th>{t("Value")}</th></tr></thead><tbody>{answer.map((record, index) => <tr key={index}><td>{record.name}</td><td>{record.ttl}</td><td>{record.kind}</td><td>{record.value}</td></tr>)}</tbody></table>)}>
    <label>{t("Name or address")}<input required {...plain} value={name} onChange={(event) => setName(event.target.value)} placeholder="example.com" /></label>
    <label>{t("Type")}<select value={asked} disabled={asked !== kind} onChange={(event) => setKind(event.target.value)}>{KINDS.map((item) => <option key={item}>{item}</option>)}</select></label>
    <label>{t("DNS server")} <span className="optional">{t("optional")}</span><input {...plain} value={server} onChange={(event) => setServer(event.target.value)} placeholder="9.9.9.9" /></label>
  </Tool>;
}

function CertificateTool() {
  const [target, setTarget] = useState("");
  const { busy, answer, error, ask } = useAsk<TlsReport & { now: number }>();
  const inspect = () => {
    const [, bracketed, bare, port] = /^(?:\[([^\]]+)\]|([^:]+|[^:]*:[^:]*:.*?))(?::(\d+))?$/.exec(target.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "")) ?? [];
    return invoke<TlsReport>("network_certificates", { host: bracketed ?? bare ?? target.trim(), port: Number(port ?? 443), name: null }).then((report) => ({ ...report, now: Date.now() }));
  };
  const day = (seconds: number) => new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return <Tool title={t("TLS certificate")} note={t("Reads what the server shows. Nothing is trusted, saved or sent.")} action={t("Read")} busy={busy} error={error} onRun={() => void ask(inspect)}
    result={answer && <div className="network-certificates">
      <p role="status" className={answer.problem ? "network-bad" : "network-good"}>{answer.problem ? t("This computer does not trust it: {problem}.", { problem: answer.problem }) : t("This computer trusts it.")} {answer.protocol}, {answer.cipher}</p>
      {answer.certificates.map((certificate, index) => {
        const days = Math.floor((certificate.validTo * 1000 - answer.now) / 86_400_000);
        return <details key={certificate.fingerprint} open={index === 0}><summary>{certificate.subject || certificate.names[0] || t("Certificate")}</summary><Facts facts={[
          [t("Issued by"), certificate.issuer],
          certificate.names.length > 0 && [t("Names"), certificate.names.join(", ")],
          [t("Valid from"), day(certificate.validFrom)],
          [t("Valid until"), <span className={days < 0 ? "network-bad" : undefined}>{day(certificate.validTo)} ({days < 0 ? (days === -1 ? t("expired yesterday") : t("expired {value} days ago", { value: -days })) : tn(days, "1 day left", "{n} days left")})</span>],
          [t("Key"), certificate.key], [t("Signature"), certificate.signature], [t("Serial number"), certificate.serial], ["SHA-256", certificate.fingerprint],
          certificate.authority && [t("Use"), t("May sign other certificates")],
        ]} /></details>;
      })}
    </div>}>
    <label>{t("Server")}<input required {...plain} value={target} onChange={(event) => setTarget(event.target.value)} placeholder="example.com:443" /></label>
  </Tool>;
}

function savedSleepers(): Sleeper[] {
  try {
    const saved: unknown = JSON.parse(readUiPref("wakeHosts") ?? "[]");
    return Array.isArray(saved) ? saved.filter((item): item is Sleeper => ["name", "mac", "address"].every((key) => typeof item?.[key] === "string")) : [];
  } catch {
    return [];
  }
}

function WakeTool() {
  const [known, setKnown] = useState(savedSleepers);
  const [draft, setDraft] = useState<Sleeper>({ name: "", mac: "", address: "255.255.255.255" });
  const { busy, answer, error, ask } = useAsk<string>();
  const save = (next: Sleeper[]) => { setKnown(next); writeUiPref("wakeHosts", JSON.stringify(next)); };
  const wake = (sleeper: Sleeper) => ask(async () => {
    await invoke("network_wake", { mac: sleeper.mac.trim(), address: sleeper.address.trim(), port: 9 });
    const name = sleeper.name.trim();
    if (name) save([{ ...sleeper, name }, ...known.filter((item) => item.name !== name)].slice(0, 50));
    return t("Sent to {name}. The computer does not answer, so give it a minute.", { name: name || sleeper.mac });
  });
  return <Tool title={t("Wake-on-LAN")} note={t("Wakes a sleeping computer in this network. It must be allowed in its firmware.")} action={t("Wake")} busy={busy} error={error} onRun={() => void wake(draft)}
    result={<>{answer && <p role="status">{answer}</p>}{known.length > 0 && <ul className="network-known">{known.map((sleeper) => <li key={sleeper.name}><span>{sleeper.name}</span><code>{sleeper.mac}</code><button type="button" className="outline-button" disabled={busy} onClick={() => void wake(sleeper)}>{t("Wake")}</button><button type="button" className="link-button" aria-label={t("Forget {name}", { name: sleeper.name })} onClick={() => save(known.filter((item) => item !== sleeper))}>{t("Forget")}</button></li>)}</ul>}</>}>
    <label>{t("Hardware address")}<input required {...plain} value={draft.mac} onChange={(event) => setDraft({ ...draft, mac: event.target.value })} placeholder="00:1A:2B:3C:4D:5E" /></label>
    <label>{t("Send to")}<input required {...plain} value={draft.address} onChange={(event) => setDraft({ ...draft, address: event.target.value })} title={t("The broadcast address of its network")} /></label>
    <label>{t("Name")} <span className="optional">{t("to keep it")}</span><input maxLength={64} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
  </Tool>;
}

function SubnetTool() {
  const [text, setText] = useState("192.168.1.10/24");
  const subnet = subnetOf(text);
  return <Tool title={t("Subnet calculator")} note={t("An address with /24 or 255.255.255.0 after it, or IPv6.")} result={subnet ? <Facts facts={[
    [t("Network"), `${subnet.network}/${subnet.prefix}`], [t("Mask"), subnet.mask], subnet.wildcard !== undefined && [t("Wildcard"), subnet.wildcard], subnet.broadcast !== undefined && [t("Broadcast address"), subnet.broadcast],
    [t("Addresses"), subnet.first === subnet.last ? subnet.first : t("{first} to {last}", { first: subnet.first, last: subnet.last })], [t("Usable"), subnet.hosts.toLocaleString()], [t("Range"), subnet.private ? t("Private") : t("Public or special")],
  ]} /> : <p role="status">{t("That is not an address with a size.")}</p>}>
    <label>{t("Address and size")}<input {...plain} value={text} onChange={(event) => setText(event.target.value)} /></label>
  </Tool>;
}

export const NetworkTools = () => <section className="network-tools" aria-label={t("Network tools")}><DnsTool /><CertificateTool /><WakeTool /><SubnetTool /></section>;
