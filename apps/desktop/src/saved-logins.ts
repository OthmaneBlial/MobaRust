import { createContext } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { SavedSession } from "./saved-session";
import type { PortableVaultStatus } from "./settings-model";

/** The password is in the vault under loginReference(id). */
export type SavedLogin = { id: string; name: string; username: string };

export const loginReference = (id: string) => `login.${id}`;

/** Every session that names this login, also for a proxy, a gateway or a sign-in step. */
export function sessionsUsing(sessions: SavedSession[], id: string): SavedSession[] {
  const reference = JSON.stringify(loginReference(id));
  return sessions.filter((session) => JSON.stringify(session).includes(reference));
}

/** The sessions that sign in with this login and still have another user name. */
export function withUsername(sessions: SavedSession[], { id, username }: SavedLogin): Array<{ original: SavedSession; session: SavedSession }> {
  return sessions
    .filter(({ auth, username: current }) => "credentialRef" in auth && auth.kind !== "privateKey" && auth.credentialRef === loginReference(id) && current !== username)
    .map((original) => ({ original, session: { ...original, username } }));
}

/** An unlocked encrypted vault is read first, so a password that is there stays there. */
async function inPortableVault(credentialId: string, isNew: boolean): Promise<boolean> {
  if (!(await invoke<PortableVaultStatus>("portable_vault_status")).unlocked) return false;
  return isNew || (await invoke<string[]>("portable_vault_list")).includes(credentialId);
}

export async function storePassword(credentialId: string, secret: string, isNew = false): Promise<void> {
  await invoke(await inPortableVault(credentialId, isNew) ? "portable_vault_put" : "vault_put", { payload: { credentialId, secret } });
}

export async function forgetPassword(credentialId: string): Promise<void> {
  await invoke(await inPortableVault(credentialId, false) ? "portable_vault_delete" : "vault_delete", { payload: { credentialId } });
}

/** The program that owns a password MobaRust cannot change. */
export function managerOf(credentialId: string): string | undefined {
  return { "bitwarden.": "Bitwarden", "onepassword.": "1Password", "keepassxc.": "KeePassXC" }[credentialId.slice(0, credentialId.indexOf(".") + 1)];
}

export const SavedLoginsContext = createContext<{
  logins: SavedLogin[];
  sessions: SavedSession[];
  /** Saves the list, and a changed user name into the sessions of `changed`. */
  save: (logins: SavedLogin[], changed?: SavedLogin) => Promise<void>;
}>({ logins: [], sessions: [], save: async () => undefined });
