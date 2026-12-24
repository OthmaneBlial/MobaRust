import { invoke } from "@tauri-apps/api/core";
import { promptText } from "./text-prompt.ts";
import { t } from "./i18n.ts";

export type SshAuthEvent =
  | { event: "closed"; requestId: string }
  | { event: "challenge"; requestId: string; host: string; port: number; username: string; name: string; instructions: string; prompts: string[] };

let authenticationActive = false;
const waitingAuthentication: Array<() => void> = [];

/** One handler per IPC channel, retained for that session's reconnects. */
export function createSshAuthHandler(onError: (message: string) => void, title = t("SSH login")): (event: SshAuthEvent) => void {
  const pending = new Map<string, AbortController>();
  return (event) => {
    if (event.event === "closed") {
      pending.get(event.requestId)?.abort();
      return;
    }
    const controller = new AbortController();
    pending.set(event.requestId, controller);
    const cancel = () => controller.abort();
    const cleanup = () => {
      pending.delete(event.requestId);
      window.removeEventListener("pagehide", cancel);
      controller.signal.removeEventListener("abort", cancelQueued);
    };
    const cancelQueued = () => {
      const index = waitingAuthentication.indexOf(start);
      if (index >= 0) {
        waitingAuthentication.splice(index, 1);
        cleanup();
      }
    };
    const start = () => {
      controller.signal.removeEventListener("abort", cancelQueued);
      authenticationActive = true;
      void (async () => {
        const responses: string[] = [];
        try {
          for (const prompt of event.prompts) {
            const response = await promptText([`${title}: ${event.username}@${event.host}:${event.port}`, event.name && t("Server challenge: {name}", { name: event.name }), event.instructions, event.name || event.instructions ? t("Server prompt: {prompt}", { prompt }) : prompt].filter(Boolean).join("\n"), "", { secret: true, signal: controller.signal });
            if (response === null) {
              if (!controller.signal.aborted) await invoke("ssh_authentication_answer", { requestId: event.requestId, responses: null });
              return;
            }
            responses.push(response);
          }
          if (!controller.signal.aborted) await invoke("ssh_authentication_answer", { requestId: event.requestId, responses });
        } catch {
          if (!controller.signal.aborted) {
            onError(t("The sign-in could not continue. Reconnect explicitly to try again."));
            await invoke("ssh_authentication_answer", { requestId: event.requestId, responses: null }).catch(() => undefined);
          }
        } finally {
          responses.fill("");
          responses.length = 0;
          cleanup();
          controller.abort();
          authenticationActive = false;
          waitingAuthentication.shift()?.();
        }
      })();
    };
    window.addEventListener("pagehide", cancel, { once: true });
    if (!authenticationActive) start();
    else if (waitingAuthentication.length < 31) {
      // Match the native bound: one active challenge and at most 31 waiters.
      waitingAuthentication.push(start);
      controller.signal.addEventListener("abort", cancelQueued, { once: true });
    } else {
      cleanup();
      controller.abort();
      void invoke("ssh_authentication_answer", { requestId: event.requestId, responses: null })
        .catch(() => onError(t("The sign-in could not continue. Reconnect explicitly to try again.")));
    }
  };
}
