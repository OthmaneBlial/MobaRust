import { invoke } from "@tauri-apps/api/core";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import { asLanguage, startLanguage } from "./languages";
import { keepPrefsInDataFolder, readUiPref } from "./workspace-layout";

// Only a portable copy answers with preferences. They must be there before the first render.
const prefs = "__TAURI_INTERNALS__" in window ? await invoke<Record<string, string> | null>("ui_prefs_load").catch(() => ({})) : null;
if (prefs) keepPrefsInDataFolder(prefs, (key, value) => { void invoke("ui_pref_save", { key, value }).catch(() => undefined); });

await startLanguage(asLanguage(readUiPref("language")));
(await import("./start")).start();
