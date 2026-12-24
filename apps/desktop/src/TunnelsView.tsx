import { useState, type ReactNode } from "react";
import { Copy, Globe, Pencil, Play, Plus, Square, Trash2 } from "lucide-react";
import { EnvironmentLabel } from "./EnvironmentField";
import { copyText } from "./clipboard";
import { formatBytes } from "./format";
import { addressOf, forwardKey, FORWARD_KINDS, isLoopback, isOpen, newForward, targetOf, type PortForward, type SavedTunnel, type SshTunnelEvent } from "./forwards";
import type { Environment } from "./marks";
import type { SavedSession } from "./saved-session";
import { targetOfSession, type SignInQuestion, type Tunnels } from "./tunnels";

const STATE = { reconnecting: "Reconnecting", listening: "Open", running: "Open", stopping: "Stopping", stopped: "Stopped", failed: "Failed" };

function status(event: SshTunnelEvent | undefined, starting: boolean, failure?: string) {
  if (starting) return "Connecting…";
  if (failure) return "Failed";
  if (!event) return "Stopped";
  const state = STATE[event.state];
  return isOpen(event) && event.state !== "reconnecting" || event.connections ? `${state} · ${event.connections} connection${event.connections === 1 ? "" : "s"} · ${formatBytes(event.bytesForwarded)}` : state;
}

function Row({ forward, event, starting = false, failure, note, onStart, onStop, onEdit, onDelete, children }: { forward: PortForward; event?: SshTunnelEvent; starting?: boolean; failure?: string; note?: ReactNode; onStart?: () => void; onStop: () => void; onEdit?: () => void; onDelete?: () => void; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const open = isOpen(event);
  const address = addressOf(forward.bind_host, open ? event.localPort : forward.bind_port);
  const error = failure ?? event?.error;
  const label = forward.name || address;
  return <li className={`tunnel-row ${error && !open ? "tunnel-failed" : open && event.state !== "reconnecting" ? "tunnel-open" : ""}`}>
    <span className="tunnel-dot" aria-hidden="true" />
    <div className="tunnel-row-copy">
      <div className="tunnel-name"><strong>{label}</strong>{note}{!isLoopback(forward.bind_host) && <span className="tunnel-exposed" title={forward.kind === "remote" ? "Other computers may reach this port on the server" : "Other computers can reach this port"}>Reachable from the network</span>}</div>
      <div className="tunnel-endpoints"><span>{FORWARD_KINDS[forward.kind].label}</span> {forward.kind === "remote" ? `server ${address}` : address}{forward.kind !== "dynamic" && <> <b aria-label="to">→</b> {targetOf(forward)}</>}</div>
      <small role="status">{status(event, starting, failure)}</small>
      {error && !(event?.state === "stopped" && !failure) && <small className="tunnel-error">{error}</small>}
      {children}
    </div>
    {open || starting
      ? <button type="button" className="outline-button" aria-label={`Stop ${label}`} onClick={onStop}><Square size={12} /> Stop</button>
      : onStart && <button type="button" className="outline-button" aria-label={`Start ${label}`} onClick={onStart}><Play size={12} /> Start</button>}
    {(open || forward.bind_port > 0) && <button type="button" className="icon-button" aria-label={`Copy the address ${address}`} title={copied ? "Copied" : "Copy the address"} onClick={() => void copyText(address).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500); }).catch(() => undefined)}><Copy size={14} /></button>}
    {onEdit && <button type="button" className="icon-button" disabled={open || starting} title={open || starting ? "Stop it first to edit it" : "Edit"} aria-label={`Edit ${label}`} onClick={onEdit}><Pencil size={14} /></button>}
    {onDelete && <button type="button" className="icon-button" title="Delete" aria-label={`Delete ${label}`} onClick={onDelete}><Trash2 size={14} /></button>}
  </li>;
}

function SignInCard({ question, onAnswer }: { question: SignInQuestion; onAnswer: (responses: string[] | null) => void }) {
  const [responses, setResponses] = useState(() => question.prompts.map(() => ""));
  return <form className="tunnel-sign-in" aria-label={`Sign in to ${question.host}`} onSubmit={(event) => { event.preventDefault(); onAnswer(responses); }}>
    <p><strong>{question.username}@{question.host}:{question.port}</strong>{question.name && ` · ${question.name}`}{question.instructions && <><br />{question.instructions}</>}</p>
    {question.prompts.map((prompt, index) => <label key={index}>{prompt}<input type="password" autoFocus={index === 0} autoComplete="off" value={responses[index]} onChange={(event) => setResponses(responses.map((text, at) => at === index ? event.target.value : text))} /></label>)}
    <button type="submit" className="primary-button">Sign in</button>
    <button type="button" className="outline-button" onClick={() => onAnswer(null)}>Cancel</button>
  </form>;
}

export function TunnelsView({ manager, saved, sessions, tab, labelOf, environmentOf, onNew, onNewSaved, onEditSession, onDelete }: {
  manager: Tunnels;
  saved: SavedTunnel[];
  sessions: SavedSession[];
  /** The SSH tab in front. */
  tab: { terminalId: string; label: string; connected: boolean; session?: SavedSession } | null;
  /** The name of the tab with this connection. */
  labelOf: (terminalId: string) => string | undefined;
  environmentOf: (session: SavedSession) => Environment | undefined;
  onNew: () => void;
  onNewSaved: (tunnel: SavedTunnel | null) => void;
  onEditSession: (session: SavedSession) => void;
  onDelete: (tunnel: SavedTunnel) => void;
}) {
  const { events, starting, failures, questions, ofTab } = manager;
  const eventOf = (id: string | undefined) => events.find(({ tunnelId }) => tunnelId === id);
  const forwards = tab?.session?.options?.ssh?.forwards ?? [];
  const listed = new Set(forwards.map((forward) => ofTab[`${tab?.terminalId} ${forwardKey(forward)}`]));
  const asForward = (event: SshTunnelEvent): PortForward => ({ kind: event.kind, bind_host: event.localHost, bind_port: event.localPort, target_host: event.targetHost, target_port: event.targetPort });
  const others = events.filter((event) => event.terminalId && !listed.has(event.tunnelId) && (event.terminalId === tab?.terminalId || isOpen(event))).reverse();
  const groups = [...new Set(saved.map(({ group }) => group ?? ""))].sort((a, b) => a.localeCompare(b));
  // A failure shows in the row.
  const startInTab = (forward: PortForward) => void (tab && manager.startInTab(tab.terminalId, forward).catch(() => undefined));
  return <section className="tunnel-view" aria-label="Tunnels">
    {tab && <div className="tunnel-group">
      <header><h2>{tab.label}</h2><span>ends with the tab</span>
        {tab.session && <button type="button" className="icon-button" aria-label={`Edit the forwards of ${tab.session.name}`} title="Edit the forwards of this session" onClick={() => onEditSession(tab.session!)}><Pencil size={14} /></button>}
        <button type="button" className="outline-button" disabled={!tab.connected} title="Start a SOCKS5 proxy on a free port of this computer" onClick={() => startInTab(newForward("dynamic"))}><Globe size={14} /> SOCKS proxy</button>
        <button type="button" className="outline-button" disabled={!tab.connected} onClick={onNew}><Plus size={14} /> New forward</button>
      </header>
      {forwards.length + others.length > 0 ? <ul>
        {forwards.map((forward, index) => {
          const slot = `${tab.terminalId} ${forwardKey(forward)}`;
          return <Row key={`${index} ${slot}`} forward={forward} event={eventOf(ofTab[slot])} starting={starting.has(slot)} failure={failures[slot]} onStart={tab.connected ? () => startInTab(forward) : undefined} onStop={() => void manager.stopInTab(tab.terminalId, ofTab[slot])} />;
        })}
        {others.map((event) => <Row key={event.tunnelId} forward={asForward(event)} event={event} note={event.terminalId !== tab.terminalId && <span className="tunnel-of">{labelOf(event.terminalId)}</span>} onStop={() => void manager.stopInTab(event.terminalId, event.tunnelId)} />)}
      </ul> : <p className="tunnel-none">No forward yet. Reach a database or a web page behind this server, or start a SOCKS proxy.</p>}
    </div>}
    {!tab && others.length > 0 && <div className="tunnel-group"><header><h2>Open tabs</h2></header><ul>{others.map((event) => <Row key={event.tunnelId} forward={asForward(event)} event={event} note={<span className="tunnel-of">{labelOf(event.terminalId)}</span>} onStop={() => void manager.stopInTab(event.terminalId, event.tunnelId)} />)}</ul></div>}
    <div className="tunnel-group">
      <header><h2>Saved tunnels</h2><span>run without a tab</span><button type="button" className={saved.length ? "outline-button" : "primary-button"} onClick={() => onNewSaved(null)}><Plus size={14} /> New saved tunnel</button></header>
      {saved.length === 0 && <p className="tunnel-none">A saved tunnel signs in like one of your sessions. It can start with MobaRust and reconnect by itself.</p>}
      {groups.map((group) => {
        const members = saved.filter((tunnel) => (tunnel.group ?? "") === group);
        const runs = ({ id }: SavedTunnel) => starting.has(id) || isOpen(eventOf(id));
        return <div key={group}>
          {(group || groups.length > 1) && <h3>{group || "No group"}{members.length > 1 && <button type="button" className="text-button" onClick={() => { const stop = members.some(runs); for (const tunnel of members) if (stop) { if (runs(tunnel)) void manager.stopSaved(tunnel.id); } else void manager.startSaved(tunnel); }}>{members.some(runs) ? "Stop all" : "Start all"}</button>}</h3>}
          <ul>{members.map((tunnel) => {
            const session = sessions.find(({ id }) => id === tunnel.session);
            const environment = session && environmentOf(session);
            const question = questions[tunnel.id];
            return <Row key={tunnel.id} forward={tunnel.forward} event={eventOf(tunnel.id)} starting={starting.has(tunnel.id)} failure={failures[tunnel.id]} onStart={() => void manager.startSaved(tunnel)} onStop={() => void manager.stopSaved(tunnel.id)} onEdit={() => onNewSaved(tunnel)} onDelete={() => onDelete(tunnel)}
              note={<><span className="tunnel-of">{targetOfSession(tunnel, sessions)}{tunnel.startWithApp ? " · starts with MobaRust" : ""}</span>{environment && <EnvironmentLabel environment={environment} />}</>}>
              {question && <SignInCard key={question.requestId} question={question} onAnswer={(responses) => void manager.answer(tunnel.id, question, responses)} />}
            </Row>;
          })}</ul>
        </div>;
      })}
    </div>
  </section>;
}
