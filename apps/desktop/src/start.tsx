import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import App from "./App";
import { CrashGuard } from "./CrashNotice";
import { watchInterface } from "./crash-report";
import { DetachedTerminal } from "./DetachedTerminal";
import { addPasswordHints } from "./password-hints";

/** Shows the interface. It is loaded after the language, because many texts are read only once. */
export function start() {
  watchInterface();
  addPasswordHints(() => "__TAURI_INTERNALS__" in window ? invoke<string | null>("keyboard_layout") : Promise.resolve(null));
  // A connection from before a network change looks open but is dead.
  if ("__TAURI_INTERNALS__" in window) window.addEventListener("online", () => { void invoke("ssh_check_connections").catch(() => undefined); });

  const detachedId = new URLSearchParams(window.location.search).get("detached");
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <CrashGuard>{detachedId ? <DetachedTerminal id={detachedId} /> : <App />}</CrashGuard>
    </StrictMode>,
  );
}
