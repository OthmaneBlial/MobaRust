import { CircleX, FileText } from "lucide-react";
import { MenuButton } from "./Menu";
import type { SessionLog } from "./session-logs";

/** Says in the status bar whether the terminal in view is written to a file. */
export function SessionLogStatus({ log, onStart, onStop, onShowFolder }: { log: SessionLog | undefined; onStart: () => void; onStop: () => void; onShowFolder: (path: string) => void }) {
  if (!log) return null;
  if (!log.open) return <button type="button" className="terminal-status-action terminal-log terminal-log-failed" title={`${log.path}: ${log.problem}`} onClick={onStart}><CircleX size={12} /> Not logged, try again</button>;
  return <MenuButton className={`terminal-status-action terminal-log ${log.problem ? "terminal-log-failed" : ""}`} label={`Logging to ${log.path}`} items={[
    { label: "Show in folder", onSelect: () => onShowFolder(log.path) },
    { label: "Stop logging", onSelect: onStop },
  ]}><FileText size={12} /> {log.problem ? "Logging, with a gap" : "Logging"}</MenuButton>;
}
