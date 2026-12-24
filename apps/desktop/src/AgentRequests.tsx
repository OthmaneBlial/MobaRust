import { useEffect, useState } from "react";
import { Bot, Play, Square } from "lucide-react";
import type { AgentRun, AgentSettings, AgentTool, AgentsManager } from "./agents";

/** A click that was meant for something else must not hit a question that just appeared. */
function useSettled() {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), 700);
    return () => window.clearTimeout(timer);
  }, []);
  return settled;
}

// Enter on a button that has the focus must not run anything.
const guard = { onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Enter") event.preventDefault(); }, title: "Click, or press Space" };

function Command({ run, onAnswer }: { run: AgentRun; onAnswer: (yes: boolean) => void }) {
  const settled = useSettled();
  return <article>
    <h3>{run.tool} asks to run a command</h3>
    <p><strong>{run.server}</strong> <code>{run.address}</code> {run.environment}</p>
    <pre className="run-output" tabIndex={0} aria-label="Command">{run.command}</pre>
    <div><button type="button" className="outline-button" onClick={() => onAnswer(false)}>Refuse</button><button type="button" className="primary-button" disabled={!settled} {...guard} onClick={() => onAnswer(true)}><Play size={13} /> Run on {run.server}</button></div>
  </article>;
}

function Pairing({ tool, program, onAccept, onRemove }: { tool: AgentTool; program: string; onAccept: () => void; onRemove: () => void }) {
  const settled = useSettled();
  return <article>
    <h3>{tool.name} calls for the first time</h3>
    <p>The program calls itself “{program}”. Accept it only if you have just set it up. It can reach no server until you allow one.</p>
    <div><button type="button" className="outline-button" onClick={onRemove}>Refuse and remove</button><button type="button" className="primary-button" disabled={!settled} {...guard} onClick={onAccept}>Accept</button></div>
  </article>;
}

/** Questions of AI tools. Never takes the focus, so keys meant for a terminal cannot answer. */
export function AgentRequests({ manager, settings, onSettings }: { manager: AgentsManager; settings: AgentSettings; onSettings: (settings: AgentSettings) => void }) {
  const { pairing, runs } = manager.overview;
  const waiting = runs.filter(({ state }) => state === "waiting");
  const running = runs.filter(({ state }) => state === "running");
  const tools = pairing.flatMap(({ tool, program }) => { const known = settings.tools.find(({ id }) => id === tool); return known ? [{ tool: known, program }] : []; });
  if (waiting.length + running.length + tools.length === 0) return null;
  return <section className="agent-requests" aria-label="Questions of AI tools" aria-live="polite">
    <header><Bot size={14} /> AI tools{waiting.length > 1 && <span>{waiting.length} commands wait</span>}</header>
    {tools.map(({ tool, program }) => <Pairing key={tool.id} tool={tool} program={program} onAccept={() => onSettings({ ...settings, tools: settings.tools.map((known) => known.id === tool.id ? { ...known, paired: true } : known) })} onRemove={() => onSettings({ ...settings, tools: settings.tools.filter(({ id }) => id !== tool.id) })} />)}
    {waiting.slice(0, 1).map((run) => <Command key={run.id} run={run} onAnswer={(yes) => manager.answer(run, yes)} />)}
    {running.map((run) => <article key={run.id} className="agent-running"><p>{run.tool} runs <code>{run.command.split("\n")[0]}</code> on {run.server}</p><button type="button" className="outline-button danger-button" onClick={() => manager.stop(run.id)}><Square size={12} /> Stop</button></article>)}
  </section>;
}
