export type ObservedHostKey = { host: string; port: number; fingerprint: string };
type Trust = { host: string; port: number; knownHostsPath?: string; pinnedFingerprint?: string };
type SavedTrust = { known_hosts_path?: string | null; pinned_fingerprint?: string | null };
type SavedTarget = SavedTrust & { protocol: string; hostname: string; port: number; jump_host_profiles?: Array<SavedTrust & { host: string; port: number }> };

const untrusted = (target: SavedTrust) => !target.known_hosts_path && !target.pinned_fingerprint;

export function hostKeyQuestion(key: ObservedHostKey, sessions: string[] = []): string {
  return `First connection to ${key.host}:${key.port}${sessions.length > 0 ? ` (${sessions.join(", ")})` : ""}.\n\nThe server identifies itself with this key:\n${key.fingerprint}\n\nIf you can, compare it with the fingerprint from your server or its administrator. MobaRust remembers the key and refuses to connect if it ever changes.\n\nTrust this server?`;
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
