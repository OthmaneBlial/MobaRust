import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Environment } from "./marks";
import type { SavedSession } from "./saved-session";
import { unattended } from "./unattended";
import { t } from "./i18n.ts";

export type AgentTool = { id: string; name: string; paired: boolean };
export type AgentSettings = { enabled: boolean; tools: AgentTool[] };
export const NO_AGENTS: AgentSettings = { enabled: false, tools: [] };

export type AgentRun = { id: string; tool: string; session: string; server: string; address: string; environment: string; command: string; seconds: number; state: "waiting" | "running" | "over"; outcome: string | null };
export type AgentGrant = { id: string; tool: string; session: string; until: number };
export type AgentOverview = { listening: boolean; problem: string | null; pairing: Array<{ tool: string; program: string }>; grants: AgentGrant[]; runs: AgentRun[] };
export type AgentHistory = { intact: boolean; entries: Array<{ time: number; tool: string; action: string; server?: string; detail?: string }> };

const NOTHING: AgentOverview = { listening: false, problem: null, pairing: [], grants: [], runs: [] };
const IS_TAURI = "__TAURI_INTERNALS__" in globalThis;

/** The same rule as in the native part, which decides. */
export const canBeAllowed = (session: SavedSession, environment: Environment | undefined) => session.protocol === "SSH" && !!environment && !environment.guarded && !/prod/i.test(environment.label);

const quoted = (word: string) => /^[\w@%+=:,./-]+$/.test(word) ? word : navigator.platform.includes("Win") ? `"${word}"` : `'${word.replaceAll("'", "'\\''")}'`;

/** What to type once in a terminal, from the words of the command the tool starts. */
export const setupFor = (words: string[]) => [
  { tool: "Claude Code", text: `claude mcp add --scope user mobarust -- ${words.map(quoted).join(" ")}` },
  { tool: "OpenCode", text: `opencode mcp add mobarust -- ${words.map(quoted).join(" ")}` },
];

export type AgentsManager = ReturnType<typeof useAgents>;

export function useAgents({ settings, sessions, connectTimeoutMs, onError }: { settings: AgentSettings | undefined; sessions: SavedSession[]; connectTimeoutMs: number; onError: (message: string) => void }) {
  const [overview, setOverview] = useState(NOTHING);
  useEffect(() => {
    if (!IS_TAURI) return;
    const listening = listen<AgentOverview>("agents-changed", ({ payload }) => setOverview(payload));
    void invoke<AgentOverview>("agents_overview").then(setOverview).catch(() => undefined);
    return () => { void listening.then((stop) => stop()).catch(() => undefined); };
  }, []);
  const known = JSON.stringify(settings ?? NO_AGENTS);
  useEffect(() => {
    if (IS_TAURI && known) void invoke("agents_sync").catch(() => undefined);
  }, [known]);

  const requestFor = useCallback((id: string) => {
    const session = sessions.find((candidate) => candidate.id === id);
    if (!session) throw new Error(t("The session is gone."));
    return unattended(session, sessions, connectTimeoutMs);
  }, [connectTimeoutMs, sessions]);
  const say = useCallback((error: unknown) => onError(error instanceof Error ? error.message : String(error)), [onError]);

  return {
    overview,
    /** Throws the reason. */
    grant: async (tool: string, session: string, minutes: number) => { await invoke("agents_grant", { tool, session, minutes, request: requestFor(session).request }); },
    revoke: (grant: string) => void invoke("agents_revoke", { grant }).catch(say),
    stop: (run: string) => void invoke("agents_stop", { run }).catch(say),
    answer: (run: AgentRun, yes: boolean) => {
      try {
        const { authEvents, request } = requestFor(run.session);
        void invoke("agents_answer", { run: run.id, request: yes ? request : null, authEvents }).catch(say);
      } catch (error) {
        say(error);
        void invoke("agents_stop", { run: run.id }).catch(say);
      }
    },
  };
}
