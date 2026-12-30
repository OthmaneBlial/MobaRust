import type { WorkspaceTerminal } from "./workspace-terminal";
import { hostOf } from "./web-session.ts";
import { t } from "./i18n.ts";

export type PlacedTerminal = Pick<WorkspaceTerminal, "reopen" | "remoteHost" | "label">;

/** Who is signed in where, and through which servers. */
export function placeOf({ reopen, remoteHost, label }: PlacedTerminal): string {
  if (reopen?.kind === "web") return hostOf(reopen.request.address);
  const request = reopen && reopen.kind !== "local" && "host" in reopen.request ? reopen.request : undefined;
  const host = request?.host ?? remoteHost;
  if (!host) return label;
  const port = request?.port;
  const usual = reopen?.kind === "ftp" ? 21 : reopen?.kind === "telnet" ? 23 : 22;
  const user = request && "username" in request ? request.username : undefined;
  const place = `${user ? `${user}@` : ""}${host}${port && port !== usual ? `:${port}` : ""}`;
  const jumps = reopen?.kind === "ssh" ? reopen.request.jumpHosts ?? [] : [];
  return [place, ...jumps.length > 0 ? [`${t("via")} ${jumps.map((jump) => jump.host).join(" → ")}`] : []].join(" · ");
}
