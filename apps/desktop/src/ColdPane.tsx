import { TerminalSquare } from "lucide-react";
import type { WorkspaceTerminal } from "./workspace-terminal";

/** Stands in for a tab of a workspace until the user connects it. */
export function ColdPane({ terminal, onConnect }: { terminal: WorkspaceTerminal; onConnect: () => void }) {
  const { label, remoteProtocol, remoteHost, localTarget } = terminal;
  return <div className="terminal-detached terminal-cold">
    <strong>{label} is not {remoteProtocol ? "connected" : "started"} yet</strong>
    <span>{remoteProtocol ? remoteHost : localTarget.cwd ? `Local shell in ${localTarget.cwd}` : "Local shell"}</span>
    <div><button type="button" className="primary-button" onClick={onConnect}><TerminalSquare size={14} /> {remoteProtocol ? "Connect" : "Start"}</button></div>
  </div>;
}
