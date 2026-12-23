import { managerOf, storePassword } from "./saved-logins";
import { promptText } from "./text-prompt";

/** Offers to replace a saved password the server refused. True means: connect again. */
export async function renewPassword(credentialId: string, host: string): Promise<boolean> {
  // Other programs keep their own passwords; the error message says where.
  if (managerOf(credentialId)) return false;
  const secret = await promptText(`${host} refused the saved password. Enter the current password to replace it everywhere it is used, or cancel to keep the saved one.`, "", { secret: true });
  if (!secret) return false;
  await storePassword(credentialId, secret);
  return true;
}
