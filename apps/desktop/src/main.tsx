import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import App from "./App";
import { DetachedTerminal } from "./DetachedTerminal";
import { keepPrefsInDataFolder } from "./workspace-layout";

// Only a portable copy answers with preferences. They must be there before the first render.
const prefs = "__TAURI_INTERNALS__" in window ? await invoke<Record<string, string> | null>("ui_prefs_load").catch(() => ({})) : null;
if (prefs) keepPrefsInDataFolder(prefs, (key, value) => { void invoke("ui_pref_save", { key, value }).catch(() => undefined); });

const detachedId = new URLSearchParams(window.location.search).get("detached");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {detachedId ? <DetachedTerminal id={detachedId} /> : <App />}
  </StrictMode>,
);
