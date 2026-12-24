import { CircleX, FileText } from "lucide-react";
import { MenuButton } from "./Menu";
import type { SessionLog } from "./session-logs";
import { t } from "./i18n.ts";

/** Says in the status bar whether the terminal in view is written to a file. */
export function SessionLogStatus({ log, onStart, onStop, onShowFolder }: { log: SessionLog | undefined; onStart: () => void; onStop: () => void; onShowFolder: (path: string) => void }) {
  if (!log) return null;
  if (!log.open) return <button type="button" className="terminal-status-action terminal-log terminal-log-failed" title={`${log.path}: ${log.problem}`} onClick={onStart}><CircleX size={12} /> {t("Not logged, try again")}</button>;
  return <MenuButton className={`terminal-status-action terminal-log ${log.problem ? "terminal-log-failed" : ""}`} label={t("Logging to {path}", { path: log.path })} items={[
    { label: t("Show in folder"), onSelect: () => onShowFolder(log.path) },
    { label: t("Stop logging"), onSelect: onStop },
  ]}><FileText size={12} /> {log.problem ? t("Logging, with a gap") : t("Logging")}</MenuButton>;
}
