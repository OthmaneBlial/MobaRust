import { t } from "./i18n.ts";

export function usesMacShortcuts(): boolean {
  return typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
}

export function matchesShortcut(event: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut.split("+");
  const key = parts[parts.length - 1];
  const usesMod = parts.includes("Mod");
  const usesMeta = usesMod && usesMacShortcuts();
  const usesCtrl = parts.includes("Ctrl") || (usesMod && !usesMeta);
  if (event.metaKey !== usesMeta || event.ctrlKey !== usesCtrl) return false;
  if (event.altKey !== parts.includes("Alt") || event.shiftKey !== parts.includes("Shift")) return false;
  const expectedKey = key === "Space" ? " " : key;
  return event.key.toLowerCase() === expectedKey.toLowerCase();
}

export function formatShortcut(shortcut: string): string {
  const isMac = usesMacShortcuts();
  return shortcut.split("+").map((part) => {
    if (part === "Mod") return isMac ? "⌘" : "Ctrl";
    if (part === "Ctrl") return isMac ? "⌃" : "Ctrl";
    if (part === "Alt") return isMac ? "⌥" : "Alt";
    if (part === "Shift") return isMac ? "⇧" : "Shift";
    if (part === "Escape") return "Esc";
    if (part === "ArrowUp") return "↑";
    if (part === "ArrowDown") return "↓";
    return part;
  }).join(" ");
}

/** Settings show the real key name of this computer; `Mod` stays the stored form. */
export function shortcutToText(shortcut: string): string {
  return shortcut.replace(/\bMod\b/, usesMacShortcuts() ? "Cmd" : "Ctrl");
}

export function shortcutFromText(text: string): string {
  return text.replace(usesMacShortcuts() ? /\b(?:Cmd|Command)\b/i : /\bCtrl\b/i, "Mod");
}

/** The keys that copy (C) or paste (V) in a terminal. */
export function clipboardShortcut(letter: "C" | "V"): string {
  return formatShortcut(usesMacShortcuts() ? `Mod+${letter}` : `Ctrl+Shift+${letter}`);
}

/** Inside a terminal on Windows and Linux, Ctrl+letter belongs to the shell, so
 * a Ctrl+letter app shortcut answers to Ctrl+Shift+letter there instead. */
export function terminalShortcut(shortcut: string): string {
  const letter = usesMacShortcuts() ? null : /^(?:Mod|Ctrl)\+([a-z])$/i.exec(shortcut);
  return letter ? `Ctrl+Shift+${letter[1]}` : shortcut;
}

export const matchesTerminalShortcut = (event: KeyboardEvent, shortcut: string) => matchesShortcut(event, terminalShortcut(shortcut));

export const TWO_PANELS_SHORTCUT = "Mod+Shift+E";
export const WHERE_SHORTCUT = "Mod+Shift+L";

/** On a Mac the menu of the app has this one. */
export const fullScreenShortcut = () => usesMacShortcuts() ? "Ctrl+Mod+F" : "F11";

/** Shortcuts that are not configurable: [action, keys]. */
export function fixedShortcuts(): Array<[string, string]> {
  const mac = usesMacShortcuts();
  return [
    [t("Go to tab 1–9"), mac ? "⌃ 1–9" : "Alt 1–9"],
    [t("Move tab left / right"), `${formatShortcut("Ctrl+Shift+PageUp")} / ${formatShortcut("PageDown")}`],
    [t("Rename tab"), formatShortcut("Mod+Shift+R")],
    [t("Reopen closed tab"), formatShortcut("Mod+Shift+T")],
    [t("Move between panes"), `${formatShortcut(mac ? "Mod+Alt" : "Alt")} ← → ↑ ↓`],
    [t("Resize pane"), `${formatShortcut(mac ? "Mod+Ctrl" : "Alt+Shift")} ← → ↑ ↓`],
    [t("Swap with next pane"), formatShortcut("Mod+Shift+X")],
    [t("Broadcast input"), formatShortcut("Mod+Shift+D")],
    [t("Command history"), formatShortcut("Mod+Shift+H")],
    [t("Show who and where"), formatShortcut(WHERE_SHORTCUT)],
    [t("Focus mode"), formatShortcut("Mod+Shift+Enter")],
    [t("Full screen"), formatShortcut(fullScreenShortcut())],
    [t("Two-panel file manager"), formatShortcut(TWO_PANELS_SHORTCUT)],
    [t("In file lists"), t("Shift ↑ ↓, Space, F2, F5 copy to the other side, F6 other side")],
    [t("Terminal text size"), t("{value} scroll, {value2} + / − / 0", { value: formatShortcut("Ctrl"), value2: formatShortcut("Mod") })],
    [t("Size of the interface"), t("{value} + / − / 0 outside a terminal", { value: formatShortcut("Mod") })],
    [t("Previous / next prompt"), `${formatShortcut("Mod+ArrowUp")} / ↓`],
    [t("Open a link in the terminal"), t("{value} click", { value: formatShortcut("Mod") })],
    ...(mac ? [] : [[t("Copy / paste in terminal"), t("Ctrl Shift C / V, Ctrl / Shift Insert")] as [string, string]]),
  ];
}
