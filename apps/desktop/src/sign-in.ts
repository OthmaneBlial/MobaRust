export type SignInStep = { wait_for: string; send?: string; credential_ref?: string };

export const MAX_SIGN_IN_STEPS = 20;

/** The steps as the user reviews them before their first run. */
export function describeSteps(steps: SignInStep[] | undefined): string | undefined {
  if (!steps?.length) return undefined;
  return steps.map(({ wait_for, send, credential_ref }, index) =>
    `${index + 1}. Wait for "${wait_for}", then send ${credential_ref !== undefined ? `the saved secret ${credential_ref}` : send ? `"${send}"` : "only Enter"}`).join("\n");
}
