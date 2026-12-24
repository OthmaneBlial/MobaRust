import assert from "node:assert/strict";
import { DesktopInput, DesktopKeyboard, guessLayout, wheelSteps } from "../src/desktop-keyboard.ts";
import { desktopFormFrom, desktopSize, splitUserName, withDesktop } from "../src/desktop-session.ts";

function keyboardFor(protocol, options = {}) {
  const sent = [];
  const keyboard = new DesktopKeyboard(protocol, { mac: false, physical: false, ...options }, {
    key: (code, pressed) => sent.push(`${pressed ? "+" : "-"}${code.toString(16)}`),
    text: (text) => sent.push(text),
  });
  const event = (code, key, held = {}) => ({ code, key, ctrlKey: false, altKey: false, metaKey: false, isComposing: false, ...held, getModifierState: (name) => name === "AltGraph" && Boolean(held.altGraph) });
  return {
    keyboard,
    press: (...args) => keyboard.press(event(...args)),
    lift: (code, key) => keyboard.lift({ code, key }),
    take: () => sent.splice(0).join(" "),
  };
}

// Characters come from the local layout, shortcuts go as keys of the US layout.
const rdp = keyboardFor("rdp");
rdp.press("KeyQ", "a");
rdp.press("Digit2", "é");
rdp.press("ShiftLeft", "Shift");
rdp.press("KeyQ", "A");
rdp.lift("ShiftLeft", "Shift");
assert.equal(rdp.take(), "a é +2a A -2a");
rdp.press("ControlLeft", "Control", { ctrlKey: true });
rdp.press("KeyQ", "a", { ctrlKey: true });
rdp.lift("KeyQ", "a");
rdp.lift("ControlLeft", "Control");
assert.equal(rdp.take(), "+1d +1e -1e -1d", "Ctrl+A of a French keyboard");
rdp.press("KeyC", "с", { ctrlKey: true });
rdp.lift("KeyC", "с");
assert.equal(rdp.take(), "+2e -2e", "a Cyrillic shortcut goes by its place");

const azerty = keyboardFor("rdp", { layout: 0x40c });
azerty.press("KeyQ", "a", { ctrlKey: true });
azerty.press("KeyC", "c", { ctrlKey: true });
azerty.press("KeyZ", "z", { ctrlKey: true });
assert.equal(azerty.take(), "+10 +2e +11", "the French layout has A and Z at other places, also for a US keyboard");
assert.deepEqual(["fr-FR", "fr-BE", "en-GB", "en-US", "es-MX", "es-ES", "ru-RU", "xx", ""].map(guessLayout), [0x40c, 0x80c, 0x809, 0x409, 0x80a, 0x40a, 0x409, 0x409, 0x409]);

// Windows adds a Ctrl key to AltGr.
rdp.press("ControlLeft", "Control", { ctrlKey: true });
rdp.press("AltRight", "AltGraph", { ctrlKey: true, altKey: true });
rdp.press("KeyE", "€", { ctrlKey: true, altKey: true, altGraph: true });
assert.equal(rdp.take(), "+1d -1d €");

assert.equal(rdp.press("BracketLeft", "Dead"), false, "a dead key belongs to the text field");
assert.equal(rdp.press("KeyE", "ê", { isComposing: true }), false);
rdp.press("Numpad7", "Home");
rdp.lift("Numpad7", "Home");
rdp.press("NumpadEnter", "Enter");
rdp.lift("NumpadEnter", "Enter");
assert.equal(rdp.take(), "+147 -147 +11c -11c");
rdp.press("CapsLock", "CapsLock");
assert.equal(rdp.take(), "");

// Nothing stays down when the window goes away.
rdp.press("AltLeft", "Alt", { altKey: true });
rdp.press("Tab", "Tab", { altKey: true });
rdp.take();
rdp.keyboard.releaseAll();
assert.equal(rdp.take(), "-38 -f");

rdp.keyboard.type("one\r\ntwo\n");
assert.equal(rdp.take(), "one +1c -1c two +1c -1c");
rdp.keyboard.type("é".repeat(1500));
assert.deepEqual(rdp.take().split(" ").map((part) => part.length), [1000, 500]);
rdp.keyboard.combine(["ControlLeft", "AltLeft", "Delete"]);
assert.equal(rdp.take(), "+1d +38 +153 -153 -38 -1d");
rdp.press("ControlLeft", "Control", { ctrlKey: true });
rdp.take();
rdp.keyboard.combine(["ControlLeft", "KeyV"]);
assert.equal(rdp.take(), "+2f -2f", "a key that the user holds stays down");

// Command works like Ctrl, and Option makes characters.
const mac = keyboardFor("rdp", { mac: true });
mac.press("MetaLeft", "Meta", { metaKey: true });
mac.press("KeyC", "c", { metaKey: true });
mac.lift("MetaLeft", "Meta");
assert.equal(mac.take(), "+1d +2e -2e -1d");
mac.press("AltLeft", "Alt", { altKey: true });
mac.press("KeyL", "@", { altKey: true });
mac.lift("AltLeft", "Alt");
assert.equal(mac.take(), "@");
mac.press("AltLeft", "Alt", { altKey: true });
mac.press("F4", "F4", { altKey: true });
mac.lift("F4", "F4");
mac.lift("AltLeft", "Alt");
assert.equal(mac.take(), "+38 +3e -3e -38");
mac.press("AltLeft", "Alt", { altKey: true });
mac.lift("AltLeft", "Alt");
assert.equal(mac.take(), "+38 -38", "Option alone opens a menu");

const physical = keyboardFor("rdp", { physical: true });
physical.press("KeyQ", "a");
physical.press("BracketLeft", "Dead");
physical.press("MetaLeft", "Meta", { metaKey: true });
assert.equal(physical.take(), "+10 +1a +15b");

const vnc = keyboardFor("vnc");
vnc.press("KeyQ", "a");
vnc.lift("KeyQ", "a");
vnc.press("Digit2", "é");
vnc.press("Numpad7", "Home");
vnc.press("MetaLeft", "Meta", { metaKey: true });
assert.equal(vnc.take(), "+61 -61 +e9 +ff50 +ffeb");
vnc.keyboard.releaseAll();
vnc.take();
vnc.keyboard.combine(["ControlLeft", "KeyV"]);
assert.equal(vnc.take(), "+ffe3 +76 -76 -ffe3");

// One thing after the other; only a newer move replaces a waiting one.
const order = [];
const waiting = [];
const input = new DesktopInput((command, { x }) => new Promise((resolve) => { order.push(`${command}${x}`); waiting.push(resolve); }), () => assert.fail("nothing failed"));
input.push("move", { x: 1 }, 0);
input.push("move", { x: 2 }, 0);
input.push("move", { x: 3 }, 0);
input.push("click", { x: 4 });
input.push("move", { x: 5 }, 1);
assert.deepEqual(order, ["move1"]);
while (waiting.length) {
  waiting.shift()();
  await new Promise((resolve) => globalThis.setTimeout(resolve, 0));
}
assert.deepEqual(order, ["move1", "move3", "click4", "move5"]);
let failures = 0;
const broken = new DesktopInput(() => Promise.reject(new Error("closed")), () => { failures += 1; });
broken.push("a", {});
broken.push("b", {});
await new Promise((resolve) => globalThis.setTimeout(resolve, 0));
assert.equal(failures, 1);

assert.deepEqual(wheelSteps(0, 120, 0), { steps: 1, rest: 0 });
assert.deepEqual(wheelSteps(0, -3, 1), { steps: -1, rest: 0 });
assert.deepEqual(wheelSteps(50, 12, 0), { steps: 1, rest: 0 });
assert.deepEqual(wheelSteps(50, -12, 0), { steps: 0, rest: -12 }, "another direction starts again");

assert.equal(desktopSize("rdp", 0, 0), null, "a hidden tab asks for nothing");
assert.deepEqual(desktopSize("rdp", 1201, 799), { width: 1200, height: 798, scale: 100 });
assert.deepEqual(desktopSize("rdp", 1200, 800, 2), { width: 2400, height: 1600, scale: 200 });
assert.deepEqual(desktopSize("rdp", 80, 9000), { width: 320, height: 4096, scale: 100 });
const large = desktopSize("vnc", 4000, 3000);
assert.ok(large.width * large.height <= 8_294_400 && large.width > 3300);

assert.deepEqual(splitUserName(" OFFICE\\ana "), { username: "ana", domain: "OFFICE" });
assert.deepEqual(splitUserName("ana@office.example"), { username: "ana@office.example" });

const saved = { id: "s1", protocol: "RDP", hostname: "pc.example", port: 3389, username: null, auth: { kind: "none" }, options: { log: true }, remote_desktop_profile: { domain: null, width: 1280, height: 720, color_depth: 32, audio_enabled: false } };
const form = desktopFormFrom(saved);
assert.equal(form.clipboardEnabled, false);
assert.equal(form.reconnectEnabled, true);
const learned = withDesktop(saved, { username: "ana", credentialId: "desktop.s1", allowInsecureVnc: false }, { trusted_certificate: "AA" });
assert.deepEqual(learned.options, { log: true, desktop: { trusted_certificate: "AA" } });
assert.deepEqual(learned.auth, { kind: "password", credentialRef: "desktop.s1" });
assert.equal(learned.username, "ana");
globalThis.console.log("Remote desktop keyboard, order and size checks passed");
