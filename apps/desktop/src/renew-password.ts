import { managerOf, storePassword } from "./saved-logins";
import { promptText } from "./text-prompt";
import { t } from "./i18n.ts";

/** Offers to replace a saved password the server refused. True means: connect again. */
export async function renewPassword(credentialId: string, host: string): Promise<boolean> {
  // Other programs keep their own passwords; the error message says where.
  if (managerOf(credentialId)) return false;
  const secret = await promptText(t("{host} refused the saved password. Enter the current password to replace it everywhere it is used, or cancel to keep the saved one.", { host }), "", { secret: true });
  if (!secret) return false;
  await storePassword(credentialId, secret);
  return true;
}
