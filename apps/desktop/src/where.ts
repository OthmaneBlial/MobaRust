import { addressOf } from "./forwards.ts";
import type { SavedSession } from "./saved-session.ts";
import { allowsOldAlgorithms, joinArguments } from "./ssh-options.ts";
import { connectionName, localShellLabel, type TerminalStatus, type WorkspaceTerminal } from "./workspace-terminal.ts";
import { t } from "./i18n.ts";

/** Who works where in one tab. `who` is short enough to read at a glance. */
export type Where = { who: string; rows: Array<{ label: string; value: string; unsafe?: boolean }> };

export const STATES: Record<TerminalStatus, string> = { starting: t("Connecting"), connected: t("Connected"), reconnecting: t("Connecting again"), closed: t("Closed"), error: t("No connection") };

/** The same in small letters, for the place beside the name of a tab. */
export const STATE_WORDS: Record<TerminalStatus, string> = { starting: t("starting"), connected: t("connected"), reconnecting: t("reconnecting"), closed: t("closed"), error: t("error") };

const PROTOCOLS = { ssh: "SSH", mosh: t("Mosh, started over SSH"), telnet: t("Telnet, not encrypted"), serial: t("Serial line"), ftp: "FTP", web: t("Web page"), rdp: "RDP", vnc: "VNC" };

export function whereOf(terminal: WorkspaceTerminal, saved: SavedSession | undefined, folder?: string): Where {
  const rows: Where["rows"] = [];
  const add = (label: string, value: string | null | undefined, unsafe = false) => { if (value) rows.push({ label, value, unsafe }); };
  const { remoteProtocol, reopen, unsaved } = terminal;
  if (!remoteProtocol && !terminal.cold) {
    const shell = localShellLabel(terminal.localTarget) ?? t("Usual shell");
    add(t("Computer"), t("This computer"));
    add(t("Shell"), shell);
    add(t("Folder"), folder ?? terminal.localTarget.cwd);
    return { who: t("This computer"), rows };
  }
  const request = reopen && reopen.kind !== "local" && "host" in reopen.request ? reopen.request : unsaved && "host" in unsaved.request ? unsaved.request : undefined;
  const user = request && "username" in request ? request.username : saved?.username;
  const host = request?.host ?? saved?.hostname ?? terminal.remoteHost ?? connectionName(terminal);
  const port = request?.port ?? saved?.port;
  const plain = remoteProtocol === "serial" || remoteProtocol === "web";
  const who = user && !plain ? `${user}@${host}` : host;
  const ssh = reopen?.kind === "ssh" ? reopen.request : undefined;
  const proxy = ssh?.ssh?.proxy;
  add(t("User"), plain ? undefined : user);
  add(remoteProtocol === "serial" ? t("Device") : t("Computer"), port && !plain ? addressOf(host, port) : host);
  add(t("Protocol"), remoteProtocol ? PROTOCOLS[remoteProtocol] : saved?.protocol, remoteProtocol === "telnet" || (reopen?.kind === "ftp" && reopen.request.security === "none"));
  add(t("Through"), ssh?.jumpHosts?.map((jump) => `${jump.username}@${addressOf(jump.host, jump.port)}`).join(" → "));
  add(t("Proxy"), proxy && (proxy.kind === "command" ? joinArguments(proxy.arguments) : `${proxy.kind === "http" ? "HTTP" : "SOCKS"} ${addressOf(proxy.host, proxy.port)}`));
  add(t("Folder"), folder);
  if (ssh?.ssh?.agent_forwarding) add(t("SSH agent"), t("The server can use your keys while you are connected"), true);
  if (allowsOldAlgorithms(ssh?.ssh)) add(t("Encryption"), t("Old algorithms are allowed"), true);
  return { who, rows };
}
