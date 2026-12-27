import { readUiPref, writeUiPref } from "./ui-prefs.ts";

const TABS_PREF = "restartTabs";

const kept = readUiPref(TABS_PREF);
if (kept) writeUiPref(TABS_PREF, "");

/** The tabs that were open when MobaRust restarted itself, once; otherwise null. */
export const TABS_FROM_RESTART = kept || null;

export const keepTabsForRestart = (tabs: readonly unknown[]) => writeUiPref(TABS_PREF, JSON.stringify(tabs));

/** After a restart that did not happen, so that a later start does not open them. */
export const forgetTabsForRestart = () => writeUiPref(TABS_PREF, "");
