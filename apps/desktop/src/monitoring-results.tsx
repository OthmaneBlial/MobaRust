import { formatDuration } from "./format";

type MonitoringProblem = { state: "critical" | "warning" | "unknown"; host: string; name: string; output: string };
export type MonitoringSource = { tool: string; ageSeconds: number | null; ok: number | null; warning: number; critical: number; unknown: number; problems: MonitoringProblem[] };

export function SourceCounts({ source: { tool, ok, warning, critical, unknown, ageSeconds } }: { source: MonitoringSource }) {
  const counts = [critical && `${critical} critical`, warning && `${warning} warning`, unknown && `${unknown} unknown`, ok && `${ok} OK`].filter(Boolean).join(", ");
  const old = ageSeconds != null && ageSeconds > 900 ? ` · ${formatDuration(ageSeconds)} old` : "";
  return <span className={critical ? "high" : warning || unknown ? "warm" : ""}>{tool}: {counts || (ok == null ? "no alarms" : "no results yet")}{old}</span>;
}

export function Problems({ source }: { source: MonitoringSource }) {
  const hidden = source.critical + source.warning + source.unknown - source.problems.length;
  return <section className="monitor-problems" aria-label={`${source.tool} problems`}>
    <strong>{source.tool}</strong>
    <ul>{source.problems.map(({ state, host, name, output }, index) => <li key={index}><b className={state === "critical" ? "high" : "warm"}>{state}</b><span>{[host, name].filter(Boolean).join(" · ")}</span><small>{output}</small></li>)}</ul>
    {hidden > 0 && <p>{hidden} more not shown.</p>}
  </section>;
}
