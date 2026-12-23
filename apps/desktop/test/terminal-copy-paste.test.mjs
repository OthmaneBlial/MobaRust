import assert from "node:assert/strict";
import { setTimeout } from "node:timers";

const system = { platform: "Linux x86_64", clipboard: { writeText: async (text) => { copies.push(text); }, readText: async () => "clipboard" } };
Object.defineProperty(globalThis, "navigator", { value: system, configurable: true });
globalThis.window = globalThis;
globalThis.document = { activeElement: null };
const { addCopyAndPaste } = await import("../src/terminal-copy-paste.ts");
const { middleClickPastes } = await import("../src/terminal-behavior.ts");

let copies = [];
let pastes = [];
let selected = "";
let onSelection;
const terminal = {
  modes: { mouseTrackingMode: "none" },
  hasSelection: () => selected !== "",
  getSelection: () => selected,
  clearSelection: () => { selected = ""; },
  focus: () => undefined,
  onSelectionChange: (listener) => { onSelection = listener; return { dispose: () => undefined }; },
};
const behavior = { copyOnSelect: false, rightClickPaste: false, middleClickPaste: false, ctrlCopyPaste: false };
const open = () => {
  const host = Object.assign(new globalThis.EventTarget(), { contains: (element) => element === "terminal" });
  const remove = addCopyAndPaste(terminal, host, { behavior: () => behavior, paste: async (source) => { pastes.push(typeof source === "string" ? source : await source()); } });
  /** Sends an event and tells whether the program or the web view still gets it. */
  const send = (type, details) => {
    let stopped = false;
    const event = Object.assign(new globalThis.Event(type, { cancelable: true }), details);
    event.stopPropagation = () => { stopped = true; };
    host.dispatchEvent(event);
    return { stopped, prevented: event.defaultPrevented };
  };
  const click = (button, details = {}) => {
    const down = send("mousedown", { button, ...details });
    return button === 2 ? { down, menu: !send("contextmenu", { button, ...details }).stopped } : { down, up: send("mouseup", { button, ...details }) };
  };
  return { host, remove, send, click };
};
const result = async (action) => { copies = []; pastes = []; const value = action(); await new Promise((resolve) => setTimeout(resolve)); return { value, copies, pastes }; };
let { send, click, remove, host } = open();

// Everything is off: the menu opens, the middle button does nothing, not even in the web view.
let done = await result(() => [click(2), click(1)]);
assert.equal(done.value[0].menu, true);
assert.equal(done.value[1].up.prevented, true);
assert.deepEqual([done.copies, done.pastes], [[], []]);

Object.assign(behavior, { rightClickPaste: true, middleClickPaste: true });
done = await result(() => click(2));
assert.deepEqual([done.value.menu, done.pastes], [false, ["clipboard"]]);
done = await result(() => click(1));
assert.deepEqual([done.value.down.stopped, done.pastes], [true, ["clipboard"]]);

// Selected text is copied once, then the next right click pastes.
selected = "picked";
done = await result(() => { click(2); click(2); });
assert.deepEqual([done.copies, done.pastes, selected], [["picked"], ["clipboard"], ""]);
selected = "picked";
behavior.copyOnSelect = true;
done = await result(() => click(2));
assert.deepEqual([done.copies, done.pastes, selected], [[], ["clipboard"], "picked"], "already copied when it was selected");

// Copy on select is for text selected in the terminal, not for matches of a search.
done = await result(() => onSelection());
assert.deepEqual(done.copies, []);
globalThis.document.activeElement = "terminal";
done = await result(() => onSelection());
assert.deepEqual(done.copies, ["picked"]);
Object.assign(behavior, { copyOnSelect: false });
selected = "";

// A program that uses the mouse gets the click, unless Shift is held.
terminal.modes.mouseTrackingMode = "vt200";
done = await result(() => [click(1), click(2)]);
assert.deepEqual([done.value[0].down.stopped, done.value[0].up.stopped, done.value[1].menu, done.pastes], [false, false, true, []]);
done = await result(() => [click(1, { shiftKey: true }), click(2, { shiftKey: true })]);
assert.deepEqual([done.value[0].down.stopped, done.value[1].menu, done.pastes], [true, false, ["clipboard", "clipboard"]]);
terminal.modes.mouseTrackingMode = "none";

// The menu key opens the menu, also with right-click paste.
done = await result(() => { click(0); send("keydown", { key: "ContextMenu" }); return send("contextmenu", { button: 2 }); });
assert.deepEqual([done.value.stopped, done.pastes], [false, []]);

// Ctrl+C and Ctrl+V belong to the shell until the user asks for them.
const key = (name, details = {}) => send("keydown", { key: name, ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, ...details });
selected = "picked";
done = await result(() => [key("c"), key("v")]);
assert.deepEqual([done.value.map((event) => event.stopped), done.copies], [[false, false], []]);
behavior.ctrlCopyPaste = true;
done = await result(() => [key("c"), key("c"), key("v"), key("v", { shiftKey: true }), key("v", { altKey: true })]);
assert.deepEqual(done.value.map((event) => event.stopped), [true, false, true, false, false], "without a selection Ctrl+C still stops a program");
assert.equal(done.value[2].prevented, false, "the web view pastes");
assert.deepEqual(done.copies, ["picked"]);
done = await result(() => send("paste", { clipboardData: { getData: () => "pasted" } }));
assert.deepEqual([done.value.stopped, done.pastes], [true, ["pasted"]]);

remove();
done = await result(() => { send("paste", { clipboardData: { getData: () => "pasted" } }); click(1); });
assert.deepEqual(done.pastes, []);
assert.ok(host);

// On a Mac, Ctrl+click is a right click and Ctrl+C is always for the shell.
assert.equal(middleClickPastes(undefined), true);
system.platform = "MacIntel";
assert.deepEqual([middleClickPastes(undefined), middleClickPastes(true)], [false, true]);
({ send, click } = open());
selected = "picked";
done = await result(() => key("c"));
assert.equal(done.value.stopped, false);
done = await result(() => { click(0, { ctrlKey: true }); return send("contextmenu", { button: 0, ctrlKey: true }); });
assert.deepEqual([done.value.stopped, done.copies], [true, ["picked"]]);
