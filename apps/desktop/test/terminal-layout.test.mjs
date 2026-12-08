import assert from "node:assert/strict";
import { neighborPane, resizePane, swapWithNextPane } from "../src/terminal-layout.ts";
import { matchesTerminalShortcut } from "../src/keyboard-shortcuts.ts";
import { preapproveStartup, startupPreapproved } from "../src/workspace-layout.ts";

const pane = (terminalId) => ({ kind: "pane", terminalId });
// a | (b over c)
const layout = { kind: "split", direction: "right", ratio: 50, first: pane("a"), second: { kind: "split", direction: "down", ratio: 60, first: pane("b"), second: pane("c") } };
assert.equal(neighborPane(layout, "a", "ArrowRight"), "b");
assert.equal(neighborPane(layout, "a", "ArrowLeft"), null);
assert.equal(neighborPane(layout, "b", "ArrowDown"), "c");
assert.equal(neighborPane(layout, "c", "ArrowLeft"), "a");
assert.equal(neighborPane(pane("a"), "a", "ArrowUp"), null);
assert.equal(resizePane(layout, "c", "ArrowLeft").ratio, 45);
assert.equal(resizePane(layout, "c", "ArrowDown").second.ratio, 65);
assert.equal(resizePane(layout, "a", "ArrowDown"), layout);
assert.equal(resizePane({ ...layout, ratio: 80 }, "a", "ArrowRight").ratio, 80);
assert.equal(swapWithNextPane(layout, "c").first.terminalId, "c");
assert.equal(swapWithNextPane(layout, "c").second.second.terminalId, "a");

const key = (value, mods = {}) => ({ key: value, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
Object.defineProperty(globalThis, "navigator", { value: { platform: "Linux x86_64" }, configurable: true });
assert.equal(matchesTerminalShortcut(key("w", { ctrlKey: true }), "Mod+W"), false);
assert.equal(matchesTerminalShortcut(key("W", { ctrlKey: true, shiftKey: true }), "Mod+W"), true);
assert.equal(matchesTerminalShortcut(key("ArrowRight", { ctrlKey: true, shiftKey: true }), "Mod+Shift+ArrowRight"), true);
Object.defineProperty(globalThis, "navigator", { value: { platform: "MacIntel" }, configurable: true });
assert.equal(matchesTerminalShortcut(key("w", { metaKey: true }), "Mod+W"), true);

const store = new Map();
Object.defineProperty(globalThis, "localStorage", { value: { getItem: (id) => store.get(id) ?? null, setItem: (id, value) => store.set(id, value) }, configurable: true });
preapproveStartup("one", " htop ");
assert.equal(startupPreapproved("one", "htop"), true);
assert.equal(startupPreapproved("one", "htop; rm x"), false);
assert.equal(startupPreapproved("two", "htop"), false);
assert.equal(startupPreapproved("one", ""), false);
preapproveStartup("one", null);
assert.equal(startupPreapproved("one", "htop"), false);
