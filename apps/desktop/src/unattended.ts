import { Channel, invoke } from "@tauri-apps/api/core";
import { requestFromSavedSession } from "./connection-requests";
import type { SavedSession } from "./saved-session";
import type { SshAuthEvent } from "./ssh-authentication";
import { proxyProgram } from "./ssh-options";
import { connectionOnly } from "./tunnels";
import { proxyApproval, startupPreapproved } from "./workspace-layout";
import { t } from "./i18n.ts";

/** A connection for one command that nobody watches: whatever needs an answer fails. */
export function unattended(session: SavedSession, catalog: SavedSession[], connectTimeoutMs: number) {
  const request = requestFromSavedSession(session, catalog);
  if (!request) throw new Error(t("The session has no user name or sign-in."));
  const program = proxyProgram(request);
  if (program && !startupPreapproved(proxyApproval(session.id), program)) throw new Error(t("Its proxy command was not reviewed yet. Open the session once."));
  let asked = false;
  const authEvents = new Channel<SshAuthEvent>();
  authEvents.onmessage = (event) => {
    if (event.event !== "challenge") return;
    asked = true;
    void invoke("ssh_authentication_answer", { requestId: event.requestId, responses: null }).catch(() => undefined);
  };
  return {
    authEvents,
    request: { ...connectionOnly(request), reconnectAttempts: 0, connectTimeoutMs },
    /** What went wrong, in words that say what to do. */
    explain: (failure: unknown) => {
      if (asked) return t("The server asked for a password or code. Save the password in the vault or use a key.");
      if (failure && typeof failure === "object" && "observedHostKey" in failure && failure.observedHostKey) return t("Its host key is not known here. Open the session once and check the key.");
      return failure && typeof failure === "object" && "message" in failure ? String(failure.message) : String(failure);
    },
  };
}
