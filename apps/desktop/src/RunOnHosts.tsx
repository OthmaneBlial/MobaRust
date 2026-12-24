import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Download, Play, Square, X } from "lucide-react";
import { NumberInput } from "./DialogSections";
import { EnvironmentLabel } from "./EnvironmentField";
import type { Environment } from "./marks";
import { Modal } from "./Modal";
import { diffLines, finished, groupRuns, runOnHosts, succeeded, toJson, toTsv, type HostOutput, type HostRun, type ResultGroup } from "./run-on-hosts";
import type { SavedSession } from "./saved-session";
import { unattended } from "./unattended";
import { t, tn } from "./i18n.ts";

const addressOf = ({ username, hostname, port }: SavedSession) => `${username ?? "?"}@${hostname}:${port}`;

async function runOn(session: SavedSession, catalog: SavedSession[], command: string, seconds: number, connectTimeoutMs: number, running: Set<string>): Promise<HostOutput> {
  const { authEvents, request, explain } = unattended(session, catalog, connectTimeoutMs);
  const id = crypto.randomUUID();
  running.add(id);
  try {
    return await invoke<HostOutput>("ssh_run_command", { authEvents, request: { id, command, timeoutMs: seconds * 1000, request } });
  } catch (failure) {
    throw new Error(explain(failure));
  } finally {
    running.delete(id);
  }
}

function Output({ group, base }: { group: ResultGroup; base?: ResultGroup }) {
  const [differences, setDifferences] = useState(false);
  const { output } = group;
  const text = output ? output.stdout.trimEnd() : "";
  const lines = useMemo(() => differences && base?.output ? diffLines(base.output.stdout, output?.stdout ?? "") : null, [base, differences, output]);
  if (!output) return null;
  return <>
    {base?.output && text !== base.output.stdout.trimEnd() && <label className="run-differences"><input type="checkbox" checked={differences} onChange={(event) => setDifferences(event.target.checked)} /> {t("Show only what differs from the largest group")}</label>}
    {lines ? <pre className="run-output" tabIndex={0}>{lines.filter(({ kind }) => kind !== "same").map(({ kind, text: line }, index) => <span key={index} className={`run-${kind}`}>{kind === "added" ? "+ " : "- "}{line}{"\n"}</span>)}</pre> : differences ? <p className="run-note">{t("This output is too long to compare here. Export it instead.")}</p> : <pre className="run-output" tabIndex={0}>{text || t("(no output)")}</pre>}
    {output.stderr.trim() && <><span className="run-note">{t("Error output")}</span><pre className="run-output run-stderr" tabIndex={0}>{output.stderr.trimEnd()}</pre></>}
    {output.truncated && <p className="run-note">{t("Only the first 1 MB was kept.")}</p>}
  </>;
}

export function RunOnHosts({ sessions, preselect, snippets, connectTimeoutMs, environmentOf, onRan, onExport, onClose }: {
  /** All saved sessions; jump hosts are looked up here. */
  sessions: SavedSession[];
  preselect: string[];
  snippets: Array<{ title: string; command: string }>;
  connectTimeoutMs: number;
  environmentOf: (session: SavedSession) => Environment | undefined;
  onRan: (sessionId: string) => void;
  onExport: (name: string, text: string) => Promise<void>;
  onClose: () => void;
}) {
  const hosts = useMemo(() => sessions.filter(({ protocol }) => protocol === "SSH").sort((a, b) => a.name.localeCompare(b.name)), [sessions]);
  const [command, setCommand] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(preselect));
  const [filter, setFilter] = useState("");
  const [atOnce, setAtOnce] = useState(8);
  const [seconds, setSeconds] = useState(60);
  const [stopOnFailure, setStopOnFailure] = useState(true);
  const [step, setStep] = useState<"choose" | "review" | "results">("choose");
  const [agreed, setAgreed] = useState(false);
  const [runs, setRuns] = useState<Record<string, HostRun>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const native = useRef(new Set<string>());

  const query = filter.trim().toLowerCase();
  const shown = hosts.filter(({ name, hostname, folder, tags }) => [name, hostname, folder, ...tags ?? []].join(" ").toLowerCase().includes(query));
  const targets = hosts.filter(({ id }) => selected.has(id));
  const guarded = targets.filter((session) => environmentOf(session)?.guarded);
  /** The first try avoids the servers that need the tick. */
  const first = targets.find((session) => !guarded.includes(session)) ?? targets[0];
  const blocked = (ids: string[]) => !agreed && guarded.some(({ id }) => ids.includes(id));
  const list = targets.map(({ id }) => runs[id] ?? { id, state: "waiting" as const });
  const left = list.filter(({ state }) => state === "waiting" || state === "skipped").map(({ id }) => id);
  const groups = groupRuns(list.filter(({ state }) => state !== "skipped"));
  const nameOf = (id: string) => hosts.find((host) => host.id === id)?.name ?? id;
  const ready = targets.length > 0 && command.trim().length > 0;

  const stop = () => {
    abort.current?.abort();
    for (const id of native.current) void invoke("ssh_cancel_command", { id }).catch(() => undefined);
  };
  useEffect(() => () => { abort.current?.abort(); }, []);
  const start = async (ids: string[]) => {
    if (busy || ids.length === 0 || blocked(ids)) return;
    const controller = new AbortController();
    abort.current = controller;
    setBusy(true);
    setError(null);
    setStep("results");
    await runOnHosts(ids, {
      atOnce, stopOnFailure, signal: controller.signal,
      run: (id) => { onRan(id); return runOn(hosts.find((host) => host.id === id)!, sessions, command, seconds, connectTimeoutMs, native.current); },
      onChange: (run) => setRuns((known) => ({ ...known, [run.id]: run })),
    });
    setBusy(false);
  };
  const save = async (kind: "tsv" | "json") => {
    const rows = targets.map((session) => ({ name: session.name, address: addressOf(session), run: runs[session.id] ?? { id: session.id, state: "skipped" as const } }));
    try {
      await onExport(`command-results.${kind}`, kind === "tsv" ? toTsv(rows) : toJson(command, rows));
    } catch (failure) {
      setError(String(failure));
    }
  };
  // Enter on a button that has the focus must not start anything.
  const guard = { onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Enter" && !event.ctrlKey && !event.metaKey) event.preventDefault(); }, title: t("Click, or press Ctrl+Enter or Space") };
  const count = (total: number) => tn(total, "{n} server", "{n} servers");
  const close = () => { stop(); onClose(); };
  const done = list.filter(finished).length;
  const consent = guarded.length > 0 && <label className="quick-connect-check-row run-guarded"><input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} /><span>{t("Run it on {count} marked", { count: count(guarded.length) })} {[...new Set(guarded.map((session) => environmentOf(session)!.label))].join(", ")} {t("too")}</span></label>;

  return <Modal labelledBy="run-title" onClose={busy ? () => undefined : close}>
    <section className="import-dialog run-dialog">
      <header className="import-dialog-header">
        <div><h2 id="run-title">{t("Run a command on several servers")}</h2><p>{step === "choose" ? t("Each server gets its own connection, without a terminal. Nobody can answer a question there.") : step === "review" ? t("Check the command and the servers. Nothing has run yet.") : busy ? t("{done} of {count} finished", { done, count: count(targets.length) }) : t("{count} OK, {count2} with a problem, {count3} not run", { count: list.filter(succeeded).length, count2: list.filter((run) => finished(run) && run.state !== "skipped" && !succeeded(run)).length, count3: left.length })}</p></div>
        <button type="button" className="icon-button" aria-label={t("Close")} disabled={busy} onClick={close}><X size={16} /></button>
      </header>
      {step === "choose" && <>
        <div className="run-command">
          <label>{t("Command")}<textarea data-initial-focus rows={3} value={command} spellCheck={false} autoCapitalize="off" maxLength={60_000} onChange={(event) => setCommand(event.target.value)} placeholder="df -h /" /></label>
          {snippets.length > 0 && <label>{t("From a snippet")}<select value="" onChange={(event) => setCommand(snippets[Number(event.target.value)].command)}><option value="" disabled>{t("Choose…")}</option>{snippets.map(({ title }, index) => <option key={index} value={index}>{title}</option>)}</select></label>}
        </div>
        <input className="group-picker-filter" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t("Find by name, host, folder or tag")} aria-label={t("Find servers")} />
        <div className="import-summary"><span>{t("{size} of {count} selected", { size: selected.size, count: hosts.length })}</span><span><button type="button" className="link-button" onClick={() => setSelected(new Set([...selected, ...shown.map(({ id }) => id)]))}>{query ? t("Select all found") : t("Select all")}</button> · <button type="button" className="link-button" onClick={() => setSelected(new Set())}>{t("Select none")}</button></span></div>
        <ul className="group-picker-list">{shown.map((session) => {
          const environment = environmentOf(session);
          return <li key={session.id}><label><input type="checkbox" checked={selected.has(session.id)} onChange={() => { const next = new Set(selected); if (!next.delete(session.id)) next.add(session.id); setSelected(next); }} /> <span>{session.name}</span>{environment && <EnvironmentLabel environment={environment} />} <code>{addressOf(session)}</code></label></li>;
        })}</ul>
        <div className="run-options">
          <label>{t("At the same time")}<NumberInput min={1} max={32} value={atOnce} onChange={setAtOnce} /></label>
          <label>{t("Seconds per server")}<NumberInput min={1} max={3600} value={seconds} onChange={setSeconds} /></label>
          <label className="quick-connect-check-row"><input type="checkbox" checked={stopOnFailure} onChange={(event) => setStopOnFailure(event.target.checked)} /><span>{t("Stop after the first problem")}</span></label>
        </div>
      </>}
      {step === "review" && <div className="run-review">
        <pre className="run-output" tabIndex={0} aria-label={t("Command")}>{command}</pre>
        <p>{t("{count}, {atOnce} at a time, up to {seconds} seconds each.", { count: count(targets.length), atOnce, seconds })} {stopOnFailure ? t("Stops after the first problem.") : t("Goes on after a problem.")}</p>
        <ul className="run-targets">{targets.map((session) => { const environment = environmentOf(session); return <li key={session.id}><strong>{session.name}</strong> <code>{addressOf(session)}</code>{environment && <EnvironmentLabel environment={environment} />}</li>; })}</ul>
        {consent}
      </div>}
      {step === "results" && <div className="run-results" aria-live="polite">
        {list.some(({ state }) => state === "running") && <p className="run-note">{t("Running on")} {list.filter(({ state }) => state === "running").map(({ id }) => nameOf(id)).join(", ")}</p>}
        {groups.map((group, index) => <article key={group.ids[0]} className={group.good ? "run-good" : "run-bad"}>
          <header><strong>{group.outcome}</strong><span>{group.ids.length > 1 ? `${count(group.ids.length)}: ` : ""}{group.ids.map(nameOf).join(", ")}</span></header>
          <Output group={group} base={index > 0 ? groups[0] : undefined} />
        </article>)}
        {!busy && left.length > 0 && <p className="run-note">{t("Not run: {left}", { left: left.map(nameOf).join(", ") })}</p>}
        {!busy && guarded.some(({ id }) => left.includes(id)) && consent}
      </div>}
      {error && <p role="alert" className="connect-error-inline">{error}</p>}
      <footer className="import-dialog-footer">
        {step === "choose" && <><button type="button" className="outline-button" onClick={close}>{t("Cancel")}</button><button type="button" className="primary-button" disabled={!ready} onClick={() => { setAgreed(false); setStep("review"); }}>{t("Review")}</button></>}
        {step === "review" && <>
          <button type="button" className="outline-button" autoFocus onClick={() => setStep("choose")}>{t("Back")}</button>
          {targets.length > 1 && <button type="button" className="outline-button" {...guard} disabled={blocked(targets.map(({ id }) => id))} onClick={() => void start(targets.map(({ id }) => id))}>{t("Run on all {count}", { count: targets.length })}</button>}
          <button type="button" className="primary-button" {...guard} disabled={blocked([first?.id])} onClick={() => void start([first.id])}><Play size={13} /> {targets.length > 1 ? t("Try {name} first", { name: first.name }) : t("Run on {name}", { name: first?.name })}</button>
        </>}
        {step === "results" && (busy ? <button type="button" className="outline-button danger-button" onClick={stop}><Square size={12} /> {t("Stop")}</button> : <>
            <button type="button" className="outline-button" onClick={() => { setRuns({}); setAgreed(false); setStep("choose"); }}>{t("Change the command")}</button>
            <button type="button" className="outline-button" onClick={() => void save("tsv")}><Download size={13} /> TSV</button>
            <button type="button" className="outline-button" onClick={() => void save("json")}><Download size={13} /> JSON</button>
            {left.length > 0 ? <button type="button" className="primary-button" {...guard} disabled={blocked(left)} onClick={() => void start(left)}><Play size={13} /> {t("Continue with the other {count}", { count: left.length })}</button> : <button type="button" className="primary-button" onClick={close}>{t("Done")}</button>}
          </>)}
      </footer>
    </section>
  </Modal>;
}
