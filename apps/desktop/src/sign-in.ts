import { t } from "./i18n.ts";

export type SignInStep = { wait_for: string; send?: string; credential_ref?: string };

export const MAX_SIGN_IN_STEPS = 20;

/** The steps as the user reviews them before their first run. */
export function describeSteps(steps: SignInStep[] | undefined): string | undefined {
  if (!steps?.length) return undefined;
  return steps.map(({ wait_for, send, credential_ref }, index) =>
    t("{index}. Wait for \"{waitfor}\", then send {what}", { index: index + 1, waitfor: wait_for, what: credential_ref !== undefined ? t("the saved secret {credentialref}", { credentialref: credential_ref }) : send ? `"${send}"` : t("only Enter") })).join("\n");
}
