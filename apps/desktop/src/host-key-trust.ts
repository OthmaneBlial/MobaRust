import { t } from "./i18n.ts";

export type ObservedHostKey = { host: string; port: number; fingerprint: string };
type Trust = { host: string; port: number; knownHostsPath?: string; pinnedFingerprint?: string };
type SavedTrust = { known_hosts_path?: string | null; pinned_fingerprint?: string | null };
type SavedTarget = SavedTrust & { protocol: string; hostname: string; port: number; jump_host_profiles?: Array<SavedTrust & { host: string; port: number }> };

const untrusted = (target: SavedTrust) => !target.known_hosts_path && !target.pinned_fingerprint;

export function hostKeyQuestion(keys: Array<ObservedHostKey & { sessions?: string[] }>, saved = true): string {
  const list = keys.map(({ host, port, fingerprint, sessions = [] }) => `${host}:${port}${sessions.length > 0 ? ` (${sessions.join(", ")})` : ""}\n${fingerprint}`).join("\n\n");
  return t("You have not connected here before:\n\n{list}\n\nIf you can, check each fingerprint with the server's administrator. {what}", { list, what: saved ? t("MobaRust remembers it and refuses to connect if it ever changes.") : t("MobaRust remembers it until you close the app. Save the session to keep it.") });
}

/** Compares a presented key with the ones already trusted for the same address. */
export function hostKeyHistory(key: ObservedHostKey, trusted: ObservedHostKey[]): "trusted" | "changed" | "new" {
  const same = trusted.filter(({ host, port }) => host === key.host && port === key.port);
  return same.length === 0 ? "new" : same.some(({ fingerprint }) => fingerprint === key.fingerprint) ? "trusted" : "changed";
}

/** Pins the key on the one hop that presented it. Never replaces an existing trust source. */
export function pinObservedHostKey<T extends Trust & { jumpHosts?: Trust[] }>(request: T, key: ObservedHostKey): T | null {
  const matches = (hop: Trust) => hop.host === key.host && hop.port === key.port && !hop.knownHostsPath && !hop.pinnedFingerprint;
  const jump = request.jumpHosts?.findIndex(matches) ?? -1;
  if (jump >= 0) return { ...request, jumpHosts: request.jumpHosts!.map((hop, index) => index === jump ? { ...hop, pinnedFingerprint: key.fingerprint } : hop) };
  return matches(request) ? { ...request, pinnedFingerprint: key.fingerprint } : null;
}

/** The saved profile that should remember a rejected key: the session itself, or the saved jump host it routes through. */
export function hostKeyOwner<T extends SavedTarget>(key: ObservedHostKey, session: T, catalog: T[]): T | undefined {
  const presents = (candidate: T) => candidate.protocol === "SSH" && candidate.hostname === key.host && candidate.port === key.port && untrusted(candidate);
  if (presents(session) || session.jump_host_profiles?.some((jump) => jump.host === key.host && jump.port === key.port && untrusted(jump))) return session;
  return catalog.find(presents);
}
