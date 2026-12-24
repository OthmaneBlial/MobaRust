import { t } from "./i18n.ts";

/** Port forwards as `PortForward` and `SavedTunnel` in the core know them. */
export type ForwardKind = "local" | "remote" | "dynamic";

export type PortForward = {
  name?: string;
  kind: ForwardKind;
  bind_host: string;
  /** 0 lets the system choose a free port. */
  bind_port: number;
  target_host?: string;
  target_port?: number;
  auto?: boolean;
};

export type SavedTunnel = {
  id: string;
  group?: string;
  session: string;
  startWithApp?: boolean;
  reconnects: number;
  forward: PortForward;
};

export type SshTunnelEvent = {
  tunnelId: string;
  /** Empty for a saved tunnel, which has no tab. */
  terminalId: string;
  localHost: string;
  localPort: number;
  targetHost: string;
  targetPort: number;
  kind: ForwardKind;
  state: "reconnecting" | "listening" | "running" | "stopping" | "stopped" | "failed";
  connections: number;
  bytesForwarded: number;
  error?: string | null;
};

export const FORWARD_KINDS: Record<ForwardKind, { label: string; detail: string }> = {
  local: { label: t("Local"), detail: t("A port on this computer reaches a service behind the server.") },
  remote: { label: t("Remote"), detail: t("A port on the server reaches a service on this side.") },
  dynamic: { label: t("SOCKS5 proxy"), detail: t("Programs on this computer reach any address through the server.") },
};

export const LOOPBACK = "127.0.0.1";
export const newForward = (kind: ForwardKind = "local"): PortForward => ({ kind, bind_host: LOOPBACK, bind_port: 0, ...kind !== "dynamic" && { target_host: LOOPBACK, target_port: 80 } });

export const isLoopback = (host: string) => /^(localhost|127(\.\d{1,3}){3}|::1)$/i.test(host.trim());
export const addressOf = (host: string, port: number) => `${host.includes(":") ? `[${host}]` : host}:${port}`;
export const targetOf = (forward: PortForward) => forward.kind === "dynamic" ? "SOCKS5" : addressOf(forward.target_host ?? "", forward.target_port ?? 0);
export const isOpen = (event: SshTunnelEvent | undefined): event is SshTunnelEvent => Boolean(event && event.state !== "stopped" && event.state !== "failed");

/** The same listener and target. The name and the start do not matter. */
export const forwardKey = ({ kind, bind_host, bind_port, target_host = "", target_port = 0 }: PortForward) => [kind, bind_host, bind_port, target_host, target_port].join(" ");

const EVERYWHERE = ["0.0.0.0", "::"];
/** Another forward of this computer that wants the same port. */
export function samePort<T extends { forward: PortForward }>(forward: PortForward, others: T[]): T | undefined {
  if (forward.kind === "remote" || forward.bind_port === 0) return undefined;
  const host = (value: string) => value.toLowerCase() === "localhost" ? LOOPBACK : value;
  return others.find(({ forward: other }) => other.kind !== "remote" && other.bind_port === forward.bind_port
    && (host(other.bind_host) === host(forward.bind_host) || [other.bind_host, forward.bind_host].some((value) => EVERYWHERE.includes(value))));
}

/** What the form means, without the spaces and brackets people type. */
export function cleanForward(forward: PortForward): PortForward {
  const host = (value = "") => value.trim().replace(/^\[(.*)\]$/, "$1");
  const { kind, bind_port, auto } = forward;
  const name = forward.name?.trim();
  return { ...name && { name }, kind, bind_host: host(forward.bind_host), bind_port, ...kind !== "dynamic" && { target_host: host(forward.target_host), target_port: forward.target_port }, ...auto && { auto } };
}
