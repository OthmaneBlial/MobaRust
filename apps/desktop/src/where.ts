import { addressOf } from "./forwards.ts";
import type { SavedSession } from "./saved-session.ts";
import { allowsOldAlgorithms, joinArguments } from "./ssh-options.ts";
import { connectionName, localShellLabel, type TerminalStatus, type WorkspaceTerminal } from "./workspace-terminal.ts";

/** Who works where in one tab. `who` is short enough to read at a glance. */
export type Where = { who: string; rows: Array<{ label: string; value: string; unsafe?: boolean }> };

export const STATES: Record<TerminalStatus, string> = { starting: "Connecting", connected: "Connected", reconnecting: "Connecting again", closed: "Closed", error: "No connection" };

const PROTOCOLS = { ssh: "SSH", mosh: "Mosh, started over SSH", telnet: "Telnet, not encrypted", serial: "Serial line", ftp: "FTP", web: "Web page", rdp: "RDP", vnc: "VNC" };

export function whereOf(terminal: WorkspaceTerminal, saved: SavedSession | undefined, folder?: string): Where {
  const rows: Where["rows"] = [];
  const add = (label: string, value: string | null | undefined, unsafe = false) => { if (value) rows.push({ label, value, unsafe }); };
  const { remoteProtocol, reopen, unsaved } = terminal;
  if (!remoteProtocol && !terminal.cold) {
    const shell = localShellLabel(terminal.localTarget) ?? "Usual shell";
    add("Computer", "This computer");
    add("Shell", shell);
    add("Folder", folder ?? terminal.localTarget.cwd);
    return { who: "This computer", rows };
  }
  const request = reopen && reopen.kind !== "local" && reopen.kind !== "web" ? reopen.request : unsaved && "host" in unsaved.request ? unsaved.request : undefined;
  const user = request && "username" in request ? request.username : saved?.username;
  const host = request?.host ?? saved?.hostname ?? terminal.remoteHost ?? connectionName(terminal);
  const port = request?.port ?? saved?.port;
  const plain = remoteProtocol === "serial" || remoteProtocol === "web";
  const who = user && !plain ? `${user}@${host}` : host;
  const ssh = reopen?.kind === "ssh" ? reopen.request : undefined;
  const proxy = ssh?.ssh?.proxy;
  add("User", plain ? undefined : user);
  add(remoteProtocol === "serial" ? "Device" : "Computer", port && !plain ? addressOf(host, port) : host);
  add("Protocol", remoteProtocol ? PROTOCOLS[remoteProtocol] : saved?.protocol, remoteProtocol === "telnet" || (reopen?.kind === "ftp" && reopen.request.security === "none"));
  add("Through", ssh?.jumpHosts?.map((jump) => `${jump.username}@${addressOf(jump.host, jump.port)}`).join(" → "));
  add("Proxy", proxy && (proxy.kind === "command" ? joinArguments(proxy.arguments) : `${proxy.kind === "http" ? "HTTP" : "SOCKS"} ${addressOf(proxy.host, proxy.port)}`));
  add("Folder", folder);
  if (ssh?.ssh?.agent_forwarding) add("SSH agent", "The server can use your keys while you are connected", true);
  if (allowsOldAlgorithms(ssh?.ssh)) add("Encryption", "Old algorithms are allowed", true);
  return { who, rows };
}
