import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Gauge, RefreshCw } from "lucide-react";
import { formatBytes, formatDuration } from "./format";
import { isRemoteMonitorRefreshInterval, REMOTE_MONITOR_REFRESH_INTERVALS } from "./remote-monitor";
import { readUiPref, runBounded, writeUiPref } from "./workspace-layout";

type RemoteMonitorSnapshot = {
  hostname?: string | null;
  kernel?: string | null;
  uptimeSeconds?: number | null;
  loadAverage?: [number, number, number] | null;
  memoryTotalBytes?: number | null;
  memoryAvailableBytes?: number | null;
  rootDiskUsedPercent?: number | null;
  processCount?: number | null;
  cpuUsedPercent?: number | null;
  monitoringTools: string[];
  nested?: { destination: string; snapshot: RemoteMonitorSnapshot | null } | null;
};
export type MonitoredTerminal = { id: string; label: string; sessionId: string; connected: boolean };
type MonitoringProblem = { state: "critical" | "warning" | "unknown"; host: string; name: string; output: string };
type MonitoringSource = { tool: string; ageSeconds: number | null; ok: number | null; warning: number; critical: number; unknown: number; problems: MonitoringProblem[] };
type Reading = { checks?: MonitoringSource[]; checksError?: string; snapshot?: RemoteMonitorSnapshot; error?: string; loading: boolean };
type MonitorLayout = "table" | "gauges" | "current";

const LAYOUTS: Record<MonitorLayout, string> = { table: "Table", gauges: "Gauges", current: "This server" };
const MONITOR_CONCURRENCY = 4;
const CHECKS_INTERVAL_MS = 60_000;
const NONE = "–";

type Entry = { key: string; label: string; nested?: boolean; terminal: MonitoredTerminal; reading?: Reading };

/** Each connection, followed by the server a second `ssh` in its terminal is showing. */
function monitorEntries(terminals: MonitoredTerminal[], readings: ReadonlyMap<string, Reading>): Entry[] {
  return terminals.flatMap((terminal) => {
    const reading = readings.get(terminal.sessionId);
    const entry: Entry = { key: terminal.id, label: terminal.label, terminal, reading };
    const nested = terminal.connected && !reading?.error ? reading?.snapshot?.nested : null;
    if (!nested) return [entry];
    return [entry, {
      key: `${terminal.id}-nested`, label: `${terminal.label} → ${nested.destination}`, nested: true, terminal,
      reading: { loading: false, snapshot: nested.snapshot ?? undefined, error: nested.snapshot ? undefined : `${terminal.label} cannot sign in there without a password. Connect to it in its own tab to watch it.` },
    }];
  });
}

function memoryPercent({ memoryTotalBytes: total, memoryAvailableBytes: available }: RemoteMonitorSnapshot): number | null {
  return total && available != null ? Math.max(0, total - available) * 100 / total : null;
}

/** Every open SSH connection side by side. Readings live only while this view is open. */
export function RemoteMonitorView({ terminals, currentId, onOpenTerminal }: { terminals: MonitoredTerminal[]; currentId: string; onOpenTerminal: (id: string) => void }) {
  const [layout, setLayout] = useState<MonitorLayout>(() => {
    const saved = readUiPref("monitorLayout");
    return saved && Object.hasOwn(LAYOUTS, saved) ? saved as MonitorLayout : "table";
  });
  const [readings, setReadings] = useState<ReadonlyMap<string, Reading>>(new Map());
  const [live, setLive] = useState(false);
  const [intervalSeconds, setIntervalSeconds] = useState<number>(30);
  const pendingRef = useRef(new Set<string>());
  const checkedRef = useRef(new Map<string, number>());
  const openRef = useRef(true);
  const shown = layout === "current" ? terminals.filter(({ id }) => id === currentId) : terminals;
  const shownRef = useRef(shown);
  useEffect(() => { shownRef.current = shown; });
  useEffect(() => {
    openRef.current = true;
    return () => { openRef.current = false; };
  }, []);

  const collect = async (targets: MonitoredTerminal[], automatic = false) => {
    const ready = targets.filter(({ connected, sessionId }) => connected && !pendingRef.current.has(sessionId));
    ready.forEach(({ sessionId }) => pendingRef.current.add(sessionId));
    const update = (sessionId: string, change: Partial<Reading>) => {
      if (openRef.current) setReadings((current) => new Map(current).set(sessionId, { loading: false, ...current.get(sessionId), ...change }));
    };
    await runBounded(ready, MONITOR_CONCURRENCY, async ({ sessionId }) => {
      update(sessionId, { loading: true });
      try {
        update(sessionId, { snapshot: await invoke<RemoteMonitorSnapshot>("ssh_collect_remote_monitor", { terminalId: sessionId }), error: undefined });
        // Reading a tool's checks can run its plugins, so a fast live refresh does not repeat it.
        if (automatic && Date.now() - (checkedRef.current.get(sessionId) ?? 0) < CHECKS_INTERVAL_MS) return update(sessionId, { loading: false });
        checkedRef.current.set(sessionId, Date.now());
        try {
          update(sessionId, { checks: await invoke<MonitoringSource[]>("ssh_collect_monitoring_checks", { terminalId: sessionId }), checksError: undefined, loading: false });
        } catch (reason) {
          update(sessionId, { checksError: String(reason), loading: false });
        }
      } catch (reason) {
        update(sessionId, { error: String(reason), loading: false });
      } finally {
        pendingRef.current.delete(sessionId);
      }
    }, () => !openRef.current, ({ sessionId }) => { pendingRef.current.delete(sessionId); });
  };
  const collectRef = useRef(collect);
  useEffect(() => { collectRef.current = collect; });

  // Opening the view, or a new connection appearing in it, reads that server once.
  const unread = shown.filter(({ connected, sessionId }) => connected && !readings.has(sessionId)).map(({ sessionId }) => sessionId).join(" ");
  useEffect(() => {
    if (unread) void collectRef.current(shownRef.current.filter(({ sessionId }) => unread.split(" ").includes(sessionId)));
  }, [unread]);

  useEffect(() => {
    if (!live) return;
    let timer: number | undefined;
    let stopped = false;
    const refresh = async () => {
      await collectRef.current(shownRef.current, true);
      if (!stopped) timer = window.setTimeout(refresh, intervalSeconds * 1000);
    };
    void refresh();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [intervalSeconds, live]);

  const entries = monitorEntries(shown, readings);
  const loading = shown.some(({ sessionId }) => readings.get(sessionId)?.loading);
  const chooseLayout = (next: MonitorLayout) => { setLayout(next); writeUiPref("monitorLayout", next); };

  return <section className="remote-monitor" aria-label="Server monitor">
    <div className="remote-monitor-toolbar">
      <div><strong>Server monitor</strong><p>Reads each open SSH connection. Click a server or a value to go to its terminal.</p></div>
      <div className="remote-monitor-actions">
        <div className="monitor-layouts" role="group" aria-label="Monitor view">{(Object.keys(LAYOUTS) as MonitorLayout[]).map((name) => <button key={name} type="button" aria-pressed={layout === name} onClick={() => chooseLayout(name)}>{LAYOUTS[name]}</button>)}</div>
        <label className="remote-monitor-live"><input type="checkbox" checked={live} onChange={(event) => setLive(event.target.checked)} /> Live <select value={intervalSeconds} onChange={(event) => { const next = Number(event.target.value); if (isRemoteMonitorRefreshInterval(next)) setIntervalSeconds(next); }} disabled={!live} aria-label="Live monitor interval">{REMOTE_MONITOR_REFRESH_INTERVALS.map((seconds) => <option key={seconds} value={seconds}>{seconds}s</option>)}</select></label>
        <button type="button" className="primary-button" onClick={() => void collect(shown)} disabled={loading}><RefreshCw className={loading ? "spin" : ""} size={14} /> {loading ? "Reading…" : "Refresh"}</button>
      </div>
    </div>
    {shown.length === 0 ? <div className="remote-monitor-empty"><Gauge size={21} /><strong>{terminals.length ? "The selected tab is not an SSH connection" : "No SSH connection is open"}</strong><span>{terminals.length ? "Choose Table or Gauges to see your open servers." : "Connect to a server to see its CPU, memory and disk here."}</span></div>
      : layout === "table" ? <MonitorTable entries={entries} currentId={currentId} onOpenTerminal={onOpenTerminal} />
        : <div className="monitor-gauges">{entries.map((entry) => <MonitorCard key={entry.key} entry={entry} detailed={layout === "current"} onOpen={() => onOpenTerminal(entry.terminal.id)} />)}</div>}
  </section>;
}

function MonitorTable({ entries, currentId, onOpenTerminal }: { entries: Entry[]; currentId: string; onOpenTerminal: (id: string) => void }) {
  return <div className="monitor-table-scroll"><table className="monitor-table">
    <thead><tr><th scope="col">Server</th><th scope="col">CPU</th><th scope="col">Memory</th><th scope="col">Disk /</th><th scope="col">Load 1 / 5 / 15 min</th><th scope="col">Uptime</th><th scope="col">Processes</th><th scope="col">Existing monitoring</th></tr></thead>
    <tbody>{entries.map(({ key, label, nested, terminal, reading }) => {
      const { snapshot, error, checks, checksError } = reading ?? {};
      const problem = readingProblem(terminal, error);
      return <tr key={key} className={terminal.id === currentId ? "selected" : ""} onClick={() => onOpenTerminal(terminal.id)}>
        <th scope="row"><button type="button" title={`Go to ${terminal.label}`}>{nested ? `↳ ${label.slice(terminal.label.length + 3)}` : label}</button><small>{snapshot?.hostname}</small></th>
        {problem ? <td colSpan={7} className="monitor-problem">{problem}</td> : !snapshot ? <td colSpan={7}>Reading…</td> : <>
          <td><Level percent={snapshot.cpuUsedPercent} /></td>
          <td><Level percent={memoryPercent(snapshot)} /></td>
          <td><Level percent={snapshot.rootDiskUsedPercent} /></td>
          <td>{snapshot.loadAverage?.map((value) => value.toFixed(2)).join("  ") ?? NONE}</td>
          <td>{snapshot.uptimeSeconds != null ? formatDuration(snapshot.uptimeSeconds) : NONE}</td>
          <td>{snapshot.processCount?.toLocaleString() ?? NONE}</td>
          <td><Checks snapshot={snapshot} checks={checks} error={checksError} /></td>
        </>}
      </tr>;
    })}</tbody>
  </table></div>;
}

function MonitorCard({ entry: { label, terminal, reading }, detailed, onOpen }: { entry: Entry; detailed: boolean; onOpen: () => void }) {
  const snapshot = reading?.snapshot;
  const problem = readingProblem(terminal, reading?.error);
  const details: Array<[string, string]> = !snapshot ? [] : [
    ["Load 1 / 5 / 15 min", snapshot.loadAverage?.map((value) => value.toFixed(2)).join(" / ") ?? NONE],
    ["Uptime", snapshot.uptimeSeconds != null ? formatDuration(snapshot.uptimeSeconds) : NONE],
    ["Processes", snapshot.processCount?.toLocaleString() ?? NONE],
    ...(detailed ? [
      ["Host", snapshot.hostname ?? NONE],
      ["System", snapshot.kernel ?? NONE],
      ["Memory", snapshot.memoryTotalBytes == null ? NONE : `${snapshot.memoryAvailableBytes == null ? "" : `${formatBytes(snapshot.memoryAvailableBytes)} free of `}${formatBytes(snapshot.memoryTotalBytes)}`],
    ] as Array<[string, string]> : []),
  ];
  return <article className={`monitor-card ${detailed ? "detailed" : ""}`}>
    <button type="button" className="monitor-card-title" title={`Go to ${terminal.label}`} onClick={onOpen}>{label}</button>
    {problem ? <p className="monitor-problem">{problem}</p> : !snapshot ? <p>Reading…</p> : <>
      <div className="monitor-dials">
        <Dial label="CPU" percent={snapshot.cpuUsedPercent} onOpen={onOpen} />
        <Dial label="Memory" percent={memoryPercent(snapshot)} onOpen={onOpen} />
        <Dial label="Disk /" percent={snapshot.rootDiskUsedPercent} onOpen={onOpen} />
      </div>
      <dl>{details.map(([name, value]) => <div key={name}><dt>{name}</dt><dd title={value}>{value}</dd></div>)}<div><dt>Existing monitoring</dt><dd><Checks snapshot={snapshot} checks={reading?.checks} error={reading?.checksError} /></dd></div></dl>
      {detailed && reading?.checks?.map((source) => source.problems.length > 0 && <Problems key={source.tool} source={source} />)}
    </>}
  </article>;
}

/** One line per monitoring tool: its results when they can be read, else its name. */
function Checks({ snapshot, checks = [], error }: { snapshot: RemoteMonitorSnapshot; checks?: MonitoringSource[]; error?: string }) {
  const read = new Set(checks.map(({ tool }) => tool.split(" ")[0]));
  const others = snapshot.monitoringTools.filter((tool) => !read.has(tool.split(" ")[0]));
  if (!checks.length && !others.length && !error) return <>{NONE}</>;
  return <span className="monitor-checks">
    {checks.map(({ tool, ok, warning, critical, unknown, ageSeconds }) => {
      const counts = [critical && `${critical} critical`, warning && `${warning} warning`, unknown && `${unknown} unknown`, ok && `${ok} OK`].filter(Boolean).join(", ");
      const old = ageSeconds != null && ageSeconds > 900 ? ` · ${formatDuration(ageSeconds)} old` : "";
      return <span key={tool} className={critical ? "high" : warning || unknown ? "warm" : ""}>{tool}: {counts || (ok == null ? "no alarms" : "no results yet")}{old}</span>;
    })}
    {others.length > 0 && <span title="Installed here, but MobaRust cannot read its results with this login.">{others.join(", ")}</span>}
    {error && <span className="warm" title={error}>Checks could not be read</span>}
  </span>;
}

function Problems({ source }: { source: MonitoringSource }) {
  const hidden = source.critical + source.warning + source.unknown - source.problems.length;
  return <section className="monitor-problems" aria-label={`${source.tool} problems`}>
    <strong>{source.tool}</strong>
    <ul>{source.problems.map(({ state, host, name, output }, index) => <li key={index}><b className={state === "critical" ? "high" : "warm"}>{state}</b><span>{[host, name].filter(Boolean).join(" · ")}</span><small>{output}</small></li>)}</ul>
    {hidden > 0 && <p>{hidden} more not shown.</p>}
  </section>;
}

function readingProblem(terminal: MonitoredTerminal, error?: string): string | null {
  return !terminal.connected ? "Not connected" : error ? `Could not be read: ${error}` : null;
}

function severity(percent: number): string {
  return percent >= 90 ? "high" : percent >= 75 ? "warm" : "";
}

function Level({ percent }: { percent?: number | null }) {
  if (percent == null) return <>{NONE}</>;
  return <span className={`monitor-level ${severity(percent)}`}><span aria-hidden="true"><i style={{ width: `${Math.min(100, percent)}%` }} /></span>{Math.round(percent)}%</span>;
}

function Dial({ label, percent, onOpen }: { label: string; percent?: number | null; onOpen: () => void }) {
  // pathLength=100 lets the dash length be the percentage itself.
  return <button type="button" className={`monitor-dial ${percent == null ? "" : severity(percent)}`} onClick={onOpen} aria-label={`${label} ${percent == null ? "not available" : `${Math.round(percent)}%`}`}>
    <svg viewBox="0 0 100 56" aria-hidden="true"><path d="M8 50a42 42 0 0 1 84 0" pathLength={100} />{percent != null && <path className="monitor-dial-value" d="M8 50a42 42 0 0 1 84 0" pathLength={100} strokeDasharray={`${Math.min(100, percent)} 100`} />}</svg>
    <strong>{percent == null ? NONE : `${Math.round(percent)}%`}</strong><span>{label}</span>
  </button>;
}
