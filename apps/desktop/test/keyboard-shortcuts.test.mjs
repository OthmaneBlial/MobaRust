import assert from "node:assert/strict";
import { formatShortcut, matchesShortcut, shortcutFromText, shortcutToText } from "../src/keyboard-shortcuts.ts";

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
}
