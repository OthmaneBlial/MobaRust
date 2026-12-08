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
    return part;
  }).join(" ");
}
