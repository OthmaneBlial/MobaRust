import { useSyncExternalStore, type ReactNode } from "react";
import { MapPin, MessageSquare } from "lucide-react";
import type { Terminal } from "@xterm/xterm";
import { shownFolder, watchFolders } from "./terminal-folder";
import { STATES, type Where } from "./where";
import type { TerminalStatus } from "./workspace-terminal";
import { t } from "./i18n.ts";

/** The line below the terminals. It speaks about the pane that has the keyboard. */
export function StatusBar({ status, where, terminalOf, notes, messages, onWhere, onMessages, children }: {
  /** Left out when no tab is open. */
  status?: TerminalStatus;
  where?: Where;
  terminalOf: () => Terminal | undefined;
  notes: string[];
  messages: number;
  onWhere: () => void;
  onMessages: () => void;
  children: ReactNode;
}) {
  const folder = useSyncExternalStore(watchFolders, () => shownFolder(terminalOf()));
  return <footer className="terminal-statusbar" aria-label={t("Status")}>
    <span role="status"><span className={`status-square status-${status ?? "closed"}`} aria-hidden="true" /> {status ? STATES[status] : t("No terminal")}</span>
    {where && <button type="button" className="status-where" title={t("Show who and where")} onClick={onWhere}><MapPin size={12} /> {where.who}</button>}
    {folder && <span className="status-folder" title={folder}><bdi>{folder}</bdi></span>}
    <span className="terminal-status-spacer" />
    {notes.map((note) => <span key={note} className="terminal-status-note">{note}</span>)}
    {children}
    {messages > 0 && <button type="button" className="status-messages" aria-label={t("Recent messages ({messages})", { messages })} title={t("Recent messages")} onClick={onMessages}><MessageSquare size={12} /> {messages}</button>}
  </footer>;
}
