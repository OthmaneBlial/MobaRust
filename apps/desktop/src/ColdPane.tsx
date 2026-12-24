import { TerminalSquare } from "lucide-react";
import type { WorkspaceTerminal } from "./workspace-terminal";
import { t } from "./i18n.ts";

/** Stands in for a tab of a workspace until the user connects it. */
export function ColdPane({ terminal, onConnect }: { terminal: WorkspaceTerminal; onConnect: () => void }) {
  const { label, remoteProtocol, remoteHost, localTarget } = terminal;
  return <div className="terminal-detached terminal-cold">
    <strong>{remoteProtocol ? t("{label} is not connected yet", { label }) : t("{label} is not started yet", { label })}</strong>
    <span>{remoteProtocol ? remoteHost : localTarget.cwd ? t("Local shell in {cwd}", { cwd: localTarget.cwd }) : t("Local shell")}</span>
    <div><button type="button" className="primary-button" onClick={onConnect}><TerminalSquare size={14} /> {remoteProtocol ? t("Connect") : t("Start")}</button></div>
  </div>;
}
