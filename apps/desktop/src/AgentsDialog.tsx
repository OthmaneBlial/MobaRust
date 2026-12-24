import { useEffect, useState, type FormEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Copy, Download, Plus, Trash2, X } from "lucide-react";
import { canBeAllowed, setupFor, type AgentHistory, type AgentSettings, type AgentTool, type AgentsManager } from "./agents";
import { copyText } from "./clipboard";
import { EnvironmentLabel } from "./EnvironmentField";
import type { Environment } from "./marks";
import { Modal } from "./Modal";
import type { SavedSession } from "./saved-session";

const DURATIONS = [[15, "15 minutes"], [60, "1 hour"], [240, "4 hours"], [480, "8 hours"]] as const;

function Setup({ tool }: { tool: AgentTool }) {
  const [words, setWords] = useState<string[]>([]);
  const [copied, setCopied] = useState("");
  useEffect(() => { void invoke<string[]>("agents_setup", { tool: tool.id }).then(setWords).catch(() => undefined); }, [tool.id]);
  if (words.length === 0) return null;
  return <div className="agent-setup"><p>Run the line of your tool once in a terminal, then start the tool again.</p>{setupFor(words).map((way) => <section key={way.tool}>
    <header><strong>{way.tool}</strong><button type="button" className="outline-button" onClick={() => void copyText(way.text).then(() => setCopied(way.tool)).catch(() => undefined)}><Copy size={12} /> {copied === way.tool ? "Copied" : "Copy"}</button></header>
    <pre className="run-output" tabIndex={0}>{way.text}</pre>
  </section>)}<p>Any other tool that starts local MCP servers can use the part after the two dashes.</p></div>;
}

function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function History({ onExport }: { onExport: (name: string, text: string) => Promise<void> }) {
  const [history, setHistory] = useState<AgentHistory | string>();
  const load = () => invoke<AgentHistory>("agents_history").then(setHistory).catch((error) => setHistory(String(error)));
  return <details className="agent-history" onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
    <summary>History</summary>
    {typeof history === "string" ? <p role="alert" className="connect-error-inline">{history}</p> : history && <>
      <p className={history.intact ? undefined : "network-bad"}>{!history.intact ? "Lines of this history were changed or removed outside MobaRust." : history.entries.length === 0 ? "Nothing yet." : "Complete: no line was changed or removed."}</p>
      {history.entries.length > 0 && <>
        <ul>{history.entries.slice(-200).reverse().map((entry, index) => <li key={index}><time>{new Date(entry.time).toLocaleString(undefined, { dateStyle: "short", timeStyle: "medium" })}</time><span><strong>{entry.tool}</strong> {entry.action}{entry.server && ` · ${entry.server}`}</span>{entry.detail && <code>{entry.detail}</code>}</li>)}</ul>
        <button type="button" className="outline-button" onClick={() => void onExport("ai-tools-history.json", JSON.stringify(history.entries, null, 2)).catch((error) => setHistory(String(error)))}><Download size={13} /> Export</button>
      </>}
    </>}
  </details>;
}

export function AgentsDialog({ manager, settings, sessions, environmentOf, onSettings, onExport, onClose }: {
  manager: AgentsManager;
  settings: AgentSettings;
  sessions: SavedSession[];
  environmentOf: (session: SavedSession) => Environment | undefined;
  onSettings: (settings: AgentSettings) => Promise<void>;
  onExport: (name: string, text: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [open, setOpen] = useState<string>();
  const [chosen, setChosen] = useState({ tool: "", session: "", minutes: 60 });
  const [failure, setFailure] = useState<{ at: "tools" | "servers"; text: string }>();
  const now = useMinute();
  const { overview } = manager;
  const paired = settings.tools.filter((tool) => tool.paired);
  const ssh = sessions.filter(({ protocol }) => protocol === "SSH");
  const allowed = ssh.filter((session) => canBeAllowed(session, environmentOf(session)));
  const tool = paired.find(({ id }) => id === chosen.tool) ?? paired[0];
  const session = allowed.find(({ id }) => id === chosen.session) ?? allowed[0];
  const act = async (action: () => Promise<unknown>, at: "tools" | "servers" = "tools") => {
    setFailure(undefined);
    try { await action(); } catch (error) { setFailure({ at, text: error instanceof Error ? error.message : String(error) }); }
  };
  const problem = (at: "tools" | "servers") => failure?.at === at && <p role="alert" className="connect-error-inline">{failure.text}</p>;
  const add = (event: FormEvent) => {
    event.preventDefault();
    const id = crypto.randomUUID();
    void act(async () => { await onSettings({ ...settings, tools: [...settings.tools, { id, name: name.trim(), paired: false }] }); setName(""); setOpen(id); });
  };
  return <Modal labelledBy="agents-title" onClose={onClose}>
    <section className="import-dialog agents-dialog">
      <header className="import-dialog-header">
        <div><h2 id="agents-title">AI tools</h2><p>Claude Code, OpenCode and other tools on this computer can ask for commands on servers you allow. You see each command and decide.</p></div>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={16} /></button>
      </header>
      <label className="quick-connect-check-row"><input type="checkbox" checked={settings.enabled} onChange={(event) => void act(() => onSettings({ ...settings, enabled: event.target.checked }))} /><span>Let AI tools on this computer ask</span></label>
      {problem("tools")}
      {settings.enabled && overview.problem && <p role="alert" className="connect-error-inline">{overview.problem}</p>}
      {settings.enabled && <>
        <section aria-labelledby="agents-tools"><h3 id="agents-tools">Tools</h3>
          {settings.tools.length > 0 && <ul className="agent-list">{settings.tools.map((known) => <li key={known.id}>
            <span><strong>{known.name}</strong> {known.paired ? "accepted" : "waits for its first call"}</span>
            <button type="button" className="outline-button" aria-expanded={open === known.id} onClick={() => setOpen(open === known.id ? undefined : known.id)}>Set up</button>
            <button type="button" className="icon-button" aria-label={`Remove ${known.name}`} title="Remove" onClick={() => void act(() => onSettings({ ...settings, tools: settings.tools.filter(({ id }) => id !== known.id) }))}><Trash2 size={14} /></button>
            {open === known.id && <Setup tool={known} />}
          </li>)}</ul>}
          <form className="agent-form" onSubmit={add}><label>Name of the tool<input required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} placeholder="Claude Code" /></label><button type="submit" className="outline-button" disabled={!name.trim() || settings.tools.length >= 16}><Plus size={13} /> Add</button></form>
        </section>
        {paired.length > 0 && <section aria-labelledby="agents-servers"><h3 id="agents-servers">Allowed servers</h3>
          {overview.grants.length > 0 && <ul className="agent-list">{overview.grants.map((grant) => {
            const target = sessions.find(({ id }) => id === grant.session);
            const environment = target && environmentOf(target);
            return <li key={grant.id}><span><strong>{target?.name ?? "Deleted session"}</strong> {environment && <EnvironmentLabel environment={environment} />} {settings.tools.find(({ id }) => id === grant.tool)?.name}, {Math.max(1, Math.round((grant.until - now) / 60_000))} min left</span><button type="button" className="outline-button" onClick={() => manager.revoke(grant.id)}>End</button></li>;
          })}</ul>}
          {session && tool ? <form className="agent-form" onSubmit={(event) => { event.preventDefault(); void act(() => manager.grant(tool.id, session.id, chosen.minutes), "servers"); }}>
            {paired.length > 1 && <label>Tool<select value={tool.id} onChange={(event) => setChosen({ ...chosen, tool: event.target.value })}>{paired.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>}
            <label>Server<select value={session.id} onChange={(event) => setChosen({ ...chosen, session: event.target.value })}>{allowed.map(({ id, name, folder }) => <option key={id} value={id}>{folder ? `${name} (${folder})` : name}</option>)}</select></label>
            <label>For<select value={chosen.minutes} onChange={(event) => setChosen({ ...chosen, minutes: Number(event.target.value) })}>{DURATIONS.map(([minutes, label]) => <option key={minutes} value={minutes}>{label}</option>)}</select></label>
            <button type="submit" className="outline-button">Allow</button>
          </form> : <p>No server can be allowed yet.</p>}
          {problem("servers")}
          {allowed.length < ssh.length && <p>{ssh.length - allowed.length} not listed: only servers with an environment such as Staging or Lab can be allowed. Production and guarded servers never can.</p>}
          <p>A permission ends by itself, when MobaRust closes, and when the address, user, jump hosts or host key of the session change.</p>
        </section>}
        <History onExport={onExport} />
      </>}
      <footer className="import-dialog-footer"><button type="button" className="primary-button" onClick={onClose}>Done</button></footer>
    </section>
  </Modal>;
}
