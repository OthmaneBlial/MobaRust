import { t } from "./i18n.ts";

/** One command on many servers: order, grouping and export. No connections here. */
export type HostOutput = { stdout: string; stderr: string; exitCode: number | null; signal?: string | null; truncated: boolean; timedOut: boolean; durationMs: number };
export type HostRun = { id: string; state: "waiting" | "running" | "done" | "failed" | "skipped"; output?: HostOutput; /** Why no output came. */ error?: string };

export const succeeded = (run: HostRun) => run.state === "done" && run.output?.exitCode === 0 && !run.output.timedOut;
export const finished = (run: HostRun) => run.state !== "waiting" && run.state !== "running";

/** Runs `ids` with at most `atOnce` at a time. After a failure or a stop the waiting ones are skipped. */
export async function runOnHosts(ids: string[], { atOnce, stopOnFailure, signal, run, onChange }: {
  atOnce: number;
  stopOnFailure: boolean;
  signal: AbortSignal;
  run: (id: string) => Promise<HostOutput>;
  onChange: (run: HostRun) => void;
}): Promise<void> {
  const waiting = [...ids];
  let failed = false;
  const worker = async () => {
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      if (signal.aborted || failed && stopOnFailure) {
        onChange({ id, state: "skipped" });
        continue;
      }
      onChange({ id, state: "running" });
      let result: HostRun;
      try {
        result = { id, state: "done", output: await run(id) };
      } catch (error) {
        result = { id, state: "failed", error: error instanceof Error ? error.message : String(error) };
      }
      failed ||= !succeeded(result);
      onChange(result);
    }
  };
  await Promise.all(Array.from({ length: Math.min(atOnce, ids.length) }, worker));
}

/** How a host ended, in a few words. */
export function outcome({ state, output, error }: HostRun): string {
  if (state === "skipped") return t("Not run");
  if (state === "failed") return error ?? t("Failed");
  if (!output) return state === "running" ? t("Running") : t("Waiting");
  if (output.timedOut) return t("Stopped at the time limit");
  if (output.signal) return t("Ended by {signal}", { signal: output.signal });
  return output.exitCode === null ? t("Ended without a status") : output.exitCode === 0 ? "OK" : t("Exit code {exitCode}", { exitCode: output.exitCode });
}

export type ResultGroup = { outcome: string; good: boolean; ids: string[]; output?: HostOutput };

/** Hosts that ended the same way with the same output, the largest group first. */
export function groupRuns(runs: HostRun[]): ResultGroup[] {
  const groups = new Map<string, ResultGroup>();
  for (const run of runs.filter(finished)) {
    const text = outcome(run);
    const key = JSON.stringify([run.state, text, run.output?.stdout.trimEnd(), run.output?.stderr.trimEnd()]);
    const group = groups.get(key);
    if (group) group.ids.push(run.id);
    else groups.set(key, { outcome: text, good: succeeded(run), ids: [run.id], output: run.output });
  }
  return [...groups.values()].sort((a, b) => b.ids.length - a.ids.length);
}

export type DiffLine = { kind: "same" | "added" | "removed"; text: string };
const MAX_DIFF_LINES = 1000;

/** The lines of `text` against those of `base`; null when they are too long to compare. */
export function diffLines(base: string, text: string): DiffLine[] | null {
  const a = base.trimEnd().split("\n");
  const b = text.trimEnd().split("\n");
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) return null;
  // The longest common part, from the end.
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (j >= b.length || i < a.length && common[i + 1][j] >= common[i][j + 1]) lines.push({ kind: "removed", text: a[i++] });
    else lines.push({ kind: "added", text: b[j++] });
  }
  return lines;
}

export type ExportHost = { name: string; address: string; run: HostRun };

/** One line per host. A cell that a spreadsheet would run as a formula gets a quote in front. */
export function toTsv(hosts: ExportHost[]): string {
  const cell = (value: string | number) => {
    const text = String(value).replace(/\\/g, "\\\\").replace(/\t/g, "\\t").replace(/\r?\n/g, "\\n").replace(/\r/g, "\\r");
    return typeof value === "string" && /^[=+\-@]/.test(text) ? `'${text}` : text;
  };
  const row = ({ name, address, run }: ExportHost) => [name, address, outcome(run), run.output?.exitCode ?? "", run.output?.durationMs ?? "", run.output?.stdout.trimEnd() ?? "", run.output?.stderr.trimEnd() ?? ""].map(cell).join("\t");
  return `${["name", "address", "result", "exit_code", "duration_ms", "stdout", "stderr"].join("\t")}\n${hosts.map(row).join("\n")}\n`;
}

export const toJson = (command: string, hosts: ExportHost[]) => `${JSON.stringify({ command, hosts: hosts.map(({ name, address, run }) => ({ name, address, result: outcome(run), ...run.output })) }, null, 2)}\n`;
