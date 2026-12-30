import assert from "node:assert/strict";
import { fixedShortcuts, formatShortcut, matchesShortcut, shortcutFromText, shortcutToText, terminalShortcut } from "../src/keyboard-shortcuts.ts";
import { defaultSettings } from "../src/settings-model.ts";

const key = (key, extra = {}) => ({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...extra });

for (const [platform, expected, other] of [
  ["MacIntel", "metaKey", "ctrlKey"],
  ["Win32", "ctrlKey", "metaKey"],
  ["Linux x86_64", "ctrlKey", "metaKey"],
]) {
  Object.defineProperty(globalThis, "navigator", { value: { platform }, configurable: true });
  for (const letter of ["k", "n", "f", "w"]) {
    assert.ok(matchesShortcut(key(letter, { [expected]: true }), `Mod+${letter}`));
    assert.ok(!matchesShortcut(key(letter, { [other]: true }), `Mod+${letter}`));
    assert.ok(!matchesShortcut(key(letter, { metaKey: true, ctrlKey: true }), `Mod+${letter}`));
  }
  assert.ok(matchesShortcut(key("Tab", { ctrlKey: true, shiftKey: true }), "Ctrl+Shift+Tab"));
  assert.ok(!matchesShortcut(key("Tab", { ctrlKey: true }), "Ctrl+Shift+Tab"));
  assert.equal(formatShortcut("Mod+K"), expected === "metaKey" ? "⌘ K" : "Ctrl K");
  assert.equal(shortcutToText("Mod+Shift+P"), expected === "metaKey" ? "Cmd+Shift+P" : "Ctrl+Shift+P");
  for (const stored of ["Mod+N", "Mod+Shift+ArrowRight", "Escape", "Mod"]) assert.equal(shortcutFromText(shortcutToText(stored)), stored);
  // In a terminal on Windows and Linux, Mod+K is reached as Ctrl+Shift+K.
  const fixed = fixedShortcuts().map(([, keys]) => keys);
  const seen = new Map();
  for (const [name, shortcut] of Object.entries(defaultSettings.keyboard)) {
    const formatted = formatShortcut(terminalShortcut(shortcut));
    assert.ok(!fixed.includes(formatted), `${platform}: ${shortcut} is taken twice`);
    assert.ok(!seen.has(formatted), `${platform}: ${name} (${shortcut}) collides with ${seen.get(formatted)} as ${formatted}`);
    seen.set(formatted, name);
  }
}
