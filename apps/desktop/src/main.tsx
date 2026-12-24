import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import App from "./App";
import { CrashGuard } from "./CrashNotice";
import { watchInterface } from "./crash-report";
import { DetachedTerminal } from "./DetachedTerminal";
import { addPasswordHints } from "./password-hints";
import { keepPrefsInDataFolder } from "./workspace-layout";

watchInterface();

// Only a portable copy answers with preferences. They must be there before the first render.
const prefs = "__TAURI_INTERNALS__" in window ? await invoke<Record<string, string> | null>("ui_prefs_load").catch(() => ({})) : null;
if (prefs) keepPrefsInDataFolder(prefs, (key, value) => { void invoke("ui_pref_save", { key, value }).catch(() => undefined); });

addPasswordHints(() => "__TAURI_INTERNALS__" in window ? invoke<string | null>("keyboard_layout") : Promise.resolve(null));
// A connection from before a network change looks open but is dead.
if ("__TAURI_INTERNALS__" in window) window.addEventListener("online", () => { void invoke("ssh_check_connections").catch(() => undefined); });

const detachedId = new URLSearchParams(window.location.search).get("detached");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <CrashGuard>{detachedId ? <DetachedTerminal id={detachedId} /> : <App />}</CrashGuard>
  </StrictMode>,
);
