import { useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { requestFromSavedSession, type SshConnectRequest } from "./connection-requests";
import { forwardKey, isOpen, type PortForward, type SavedTunnel, type SshTunnelEvent } from "./forwards";
import { hostKeyOwner, type ObservedHostKey } from "./host-key-trust";
import { retainOperationHistory } from "./operation-history";
import { IS_TAURI } from "./runtime";
import type { SavedSession } from "./saved-session";
import { createSshAuthHandler, type SshAuthEvent } from "./ssh-authentication";
import { settingsCommand } from "./settings-model";
import { proxyProgram } from "./ssh-options";
import { confirmSessionStartup } from "./text-prompt";
import { preapproveStartup, proxyApproval, startupPreapproved } from "./workspace-layout";
import type { WorkspaceTerminal } from "./workspace-terminal";
import { t } from "./i18n.ts";

const without = <T,>(record: Record<string, T>, id: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([key]) => key !== id));

export type SignInQuestion = Extract<SshAuthEvent, { event: "challenge" }>;
type Failure = { message: string; refusedCredential?: string; observedHostKey?: ObservedHostKey };
type Started = { tunnelId: string; bindHost: string; bindPort: number };

/** Only what the connection needs. Without a shell the rest has no use. */
export function connectionOnly({ host, port, username, auth, knownHostsPath, pinnedFingerprint, serverAliveInterval, jumpHosts, ssh, cols, rows }: SshConnectRequest): SshConnectRequest {
  return { host, port, username, auth, knownHostsPath, pinnedFingerprint, serverAliveInterval, jumpHosts, ssh: ssh && { proxy: ssh.proxy, compression: ssh.compression, old_algorithms: ssh.old_algorithms }, cols, rows };
}

const forwardRequest = ({ kind, bind_host, bind_port, target_host, target_port }: PortForward) => ({ bindHost: bind_host, bindPort: bind_port, ...kind !== "dynamic" && { targetHost: target_host, targetPort: target_port } });

export type Tunnels = ReturnType<typeof useTunnels>;

/** Every open tunnel: the ones of a tab and the saved ones, which have a connection of their own. */
export function useTunnels({ sessions, tabs, connectTimeoutMs, trustKeys, askRefusedPassword, onError, onWaiting }: {
  sessions: SavedSession[];
  tabs: WorkspaceTerminal[];
  connectTimeoutMs: number;
  /** Shows new host keys and saves the accepted ones. */
  trustKeys: (reviews: Array<{ key: ObservedHostKey; sessions: SavedSession[] }>) => Promise<boolean>;
  askRefusedPassword: (credentialId: string, host: string) => Promise<boolean>;
  onError: (message: string) => void;
  /** A tunnel that started by itself needs the user. */
  onWaiting: (message: string) => void;
}) {
  const [events, setEvents] = useState<SshTunnelEvent[]>([]);
  const [starting, setStarting] = useState<ReadonlySet<string>>(new Set());
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [questions, setQuestions] = useState<Record<string, SignInQuestion>>({});
  /** Tab and forward → the tunnel that runs it. */
  const [ofTab, setOfTab] = useState<Record<string, string>>({});
  const current = useRef({ sessions, tabs, events, ofTab, connectTimeoutMs });
  useEffect(() => { current.current = { sessions, tabs, events, ofTab, connectTimeoutMs }; });

  useEffect(() => {
    if (!IS_TAURI) return;
    const listening = listen<SshTunnelEvent>("ssh://tunnel", ({ payload }) => {
      setEvents((known) => retainOperationHistory([...known.filter(({ tunnelId }) => tunnelId !== payload.tunnelId), payload], (event) => !isOpen(event), 20));
      if (!payload.terminalId) setFailures((known) => payload.state === "failed" ? { ...known, [payload.tunnelId]: payload.error ?? t("It stopped.") } : without(known, payload.tunnelId));
    });
    listening.catch((error) => onError(t("SSH tunnel updates are unavailable: {error}", { error: String(error) })));
    return () => { void listening.then((stop) => stop()).catch(() => undefined); };
  }, [onError]);

  const mark = useCallback((id: string, busy: boolean, failure?: string) => {
    setStarting((known) => { const next = new Set(known); if (busy) next.add(id); else next.delete(id); return next; });
    setFailures((known) => failure ? { ...known, [id]: failure } : without(known, id));
  }, []);

  const stop = useCallback((tunnelId: string) => invoke("ssh_cancel_tunnel", { tunnelId }).catch((error) => onError(String(error))), [onError]);

  // Saved tunnels.
  const stopped = useRef(new Set<string>());
  /** Signs in like the saved session, with its questions, and tells the port. `null` when the user stopped it. */
  const openOn = useCallback(async (id: string, sessionId: string, forward: PortForward, { byUser, reconnects, onAuth }: { byUser: boolean; reconnects: number; onAuth: (event: SshAuthEvent) => void }): Promise<number | null> => {
    stopped.current.delete(id);
    let catalog = current.current.sessions;
    if (!byUser) catalog = (await invoke<{ sessions: SavedSession[] }>("session_list")).sessions;
    for (;;) {
      const session = catalog.find((candidate) => candidate.id === sessionId);
      if (!session) throw new Error(t("Its SSH session was deleted. Choose another one."));
      const request = requestFromSavedSession(session, catalog);
      if (!request) throw new Error(t("“{name}” has no user name or sign-in. Edit the session first.", { name: session.name }));
      const program = proxyProgram(request);
      if (program && !startupPreapproved(proxyApproval(session.id), program)) {
        if (!byUser) throw new Error(t("The proxy command of its session was not reviewed yet. Press Start to see it."));
        if (!await confirmSessionStartup(program, "", undefined, t("Run this program on your computer to connect to {host}?", { host: request.host }), t("Review proxy command"))) return null;
        preapproveStartup(proxyApproval(session.id), program);
      }
      // One channel for each try: it ends with the call.
      const authEvents = new Channel<SshAuthEvent>(onAuth);
      try {
        const { bindPort } = await invoke<{ bindPort: number }>("ssh_open_tunnel", { authEvents, request: { id, forward, request: { ...connectionOnly(request), reconnectAttempts: reconnects, connectTimeoutMs: current.current.connectTimeoutMs } } });
        return bindPort;
      } catch (error) {
        const failure: Failure = error && typeof error === "object" && "message" in error ? error as Failure : { message: String(error) };
        if (stopped.current.has(id)) return null;
        const key = failure.observedHostKey;
        const owner = key && hostKeyOwner(key, session, catalog);
        if (!byUser && (owner || failure.refusedCredential)) throw new Error(owner ? t("This server is new here. Press Start to check its key.") : failure.message);
        if (failure.refusedCredential && await askRefusedPassword(failure.refusedCredential, request.host)) continue;
        if (!owner || !await trustKeys([{ key, sessions: [owner] }])) throw new Error(failure.message);
        catalog = (await invoke<{ sessions: SavedSession[] }>("session_list")).sessions;
      }
    }
  }, [askRefusedPassword, trustKeys]);
  const startSaved = useCallback(async (tunnel: SavedTunnel, byUser = true) => {
    const { id } = tunnel;
    mark(id, true);
    const onAuth = (event: SshAuthEvent) => {
      if (event.event === "challenge" && !byUser) onWaiting(t("The tunnel “{name}” waits for your sign-in.", { name: tunnel.forward.name || targetOfSession(tunnel, current.current.sessions) }));
      setQuestions((known) => event.event === "challenge" ? { ...known, [id]: event } : known[id]?.requestId === event.requestId ? without(known, id) : known);
    };
    try {
      await openOn(id, tunnel.session, tunnel.forward, { byUser, reconnects: tunnel.reconnects, onAuth });
      mark(id, false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      mark(id, false, message);
      if (!byUser) onWaiting(t("The tunnel “{name}” did not start. {message}", { name: tunnel.forward.name || targetOfSession(tunnel, current.current.sessions), message }));
    }
  }, [mark, onWaiting, openOn]);
  const stopSaved = useCallback((id: string) => { stopped.current.add(id); return stop(id); }, [stop]);
  /** The way of one tab through a saved session: to one address, or a SOCKS proxy for a web page. */
  const openForTab = useCallback(async (id: string, sessionId: string, target?: { host: string; port: number }): Promise<number> => {
    const port = await openOn(id, sessionId, { kind: target ? "local" : "dynamic", bind_host: "127.0.0.1", bind_port: 0, target_host: target?.host ?? "", target_port: target?.port ?? 0 }, { byUser: true, reconnects: 3, onAuth: createSshAuthHandler(onError, target ? t("Sign in for the remote desktop") : t("Sign in for the web page")) });
    if (port === null) throw new Error(t("The SSH session was not opened."));
    return port;
  }, [onError, openOn]);

  const startedWithApp = useRef(false);
  useEffect(() => {
    if (!IS_TAURI || startedWithApp.current) return;
    startedWithApp.current = true;
    void settingsCommand("settings_get").then(({ tunnels }) => {
      for (const tunnel of tunnels ?? []) if (tunnel.startWithApp) void startSaved(tunnel, false);
    }).catch(() => undefined); // The app says that the settings did not load.
  }, [startSaved]);

  const answer = useCallback((id: string, question: SignInQuestion, responses: string[] | null) => {
    setQuestions((known) => without(known, id));
    return invoke("ssh_authentication_answer", { requestId: question.requestId, responses })
      // Without an answer the tunnel would ask again at the next try.
      .then(() => responses ? undefined : stopSaved(id))
      .catch((error) => onError(String(error)));
  }, [onError, stopSaved]);

  // Forwards of a tab.
  /** The forwards each connected tab should have; a lost line starts them again. */
  const wanted = useRef(new Map<string, PortForward[]>());
  const startInTab = useCallback(async (terminalId: string, forward: PortForward) => {
    const slot = `${terminalId} ${forwardKey(forward)}`;
    wanted.current.set(terminalId, [...(wanted.current.get(terminalId) ?? []).filter((other) => forwardKey(other) !== forwardKey(forward)), forward]);
    mark(slot, true);
    try {
      const started = await invoke<Started>(`ssh_start_${forward.kind}_forward`, { terminalId, request: forwardRequest(forward) });
      setOfTab((known) => ({ ...known, [slot]: started.tunnelId }));
      mark(slot, false);
      return started;
    } catch (error) {
      mark(slot, false, String(error));
      throw error;
    }
  }, [mark]);

  const stopInTab = useCallback((terminalId: string, tunnelId: string) => {
    wanted.current.set(terminalId, (wanted.current.get(terminalId) ?? []).filter((forward) => current.current.ofTab[`${terminalId} ${forwardKey(forward)}`] !== tunnelId));
    return stop(tunnelId);
  }, [stop]);
  const connected = useRef(new Set<string>());
  useEffect(() => {
    for (const tab of tabs) {
      const terminalId = tab.remoteSessionId;
      if (tab.remoteProtocol !== "ssh" || !terminalId) continue;
      if (tab.status !== "connected") { connected.current.delete(terminalId); continue; }
      if (connected.current.has(terminalId)) continue;
      connected.current.add(terminalId);
      const session = tab.savedId && current.current.sessions.find(({ id }) => id === tab.savedId);
      if (!wanted.current.has(terminalId)) wanted.current.set(terminalId, session ? (session.options?.ssh?.forwards ?? []).filter(({ auto }) => auto) : []);
      const siblings = tabs.filter((other) => other !== tab && other.savedId === tab.savedId && other.remoteSessionId);
      for (const forward of wanted.current.get(terminalId)!) {
        // A second tab of the same session leaves the port to the first one.
        const taken = siblings.some((other) => isOpen(current.current.events.find(({ tunnelId }) => tunnelId === current.current.ofTab[`${other.remoteSessionId} ${forwardKey(forward)}`])));
        if (!taken) startInTab(terminalId, forward).catch((error) => onError(t("{label}: the forward {name} did not start. {error}", { label: tab.label, name: forward.name || t("on port {bindport}", { bindport: forward.bind_port }), error: String(error) })));
      }
    }
  }, [onError, startInTab, tabs]);

  return { events, starting, failures, questions, ofTab, stop, startSaved, stopSaved, openForTab, answer, startInTab, stopInTab };
}

export const targetOfSession = (tunnel: SavedTunnel, sessions: SavedSession[]) => sessions.find(({ id }) => id === tunnel.session)?.name ?? t("deleted session");
