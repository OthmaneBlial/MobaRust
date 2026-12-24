import { invoke } from "@tauri-apps/api/core";
import { IS_TAURI } from "./runtime";

let written = 0;

/** Only the kind of the error and its places go into the report, never its message. */
export function reportInterfaceError(error: unknown) {
  if (!IS_TAURI || !(error instanceof Error) || written === 5) return;
  written += 1;
  void invoke("crash_report_interface", { name: error.name, stack: error.stack ?? "" }).catch(() => {});
}

export function watchInterface() {
  window.addEventListener("error", (event) => reportInterfaceError(event.error));
  window.addEventListener("unhandledrejection", (event) => reportInterfaceError(event.reason));
}
