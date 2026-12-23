import { describeSteps, type SignInStep } from "./sign-in";
import { confirmSessionStartup } from "./text-prompt";
import { preapproveStartup, signInApproval, startupPreapproved } from "./workspace-layout";

/** Shows the steps before their first run, and again after a change. */
export async function approveSignIn(savedId: string | undefined, steps: SignInStep[] | undefined, destination: string, stillAllowed?: () => boolean): Promise<boolean> {
  const text = describeSteps(steps);
  if (!text || startupPreapproved(savedId && signInApproval(savedId), text)) return true;
  if (!await confirmSessionStartup(text, "", stillAllowed, `Let MobaRust answer ${destination} with these steps?`, "Review sign-in steps")) return false;
  if (savedId) preapproveStartup(signInApproval(savedId), text);
  return true;
}
