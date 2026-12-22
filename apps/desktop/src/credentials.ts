import { invoke } from "@tauri-apps/api/core";

/** Shows the password in a system dialog. It never comes back to this page. */
export function showSavedPassword(credentialId: string): Promise<void> {
  return invoke("credential_show", { payload: { credentialId: credentialId.trim() } });
}
