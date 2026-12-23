import assert from "node:assert/strict";
import { setTimeout } from "node:timers";
import { addRemoteCopy, noteTyping } from "../src/terminal-clipboard.ts";

let now = 100_000;
globalThis.performance.now = () => now;
let osc;
const terminal = { parser: { registerOscHandler: (id, handler) => { assert.equal(id, 52); osc = handler; } } };
let allowed = false;
let copies = [];
let refused = [];
let finish;
addRemoteCopy(terminal, () => allowed, (text) => { copies.push(text); return new Promise((resolve) => { finish = resolve; }); }, (reason) => refused.push(reason));
const send = async (data) => { copies = []; refused = []; assert.equal(osc(data), true); finish?.(); await new Promise((resolve) => setTimeout(resolve)); };
const encode = (text) => globalThis.Buffer.from(text).toString("base64");

noteTyping(terminal, "y");
await send(`c;${encode("secret")}`);
assert.deepEqual([copies, refused], [[], []], "off means that nothing happens, not even a message");

allowed = true;
await send(`c;${encode("h\u00e9llo \u{1f44d}\n")}`);
assert.deepEqual(copies, ["h\u00e9llo \u{1f44d}\n"]);
await send(`;${encode("empty target")}`);
assert.deepEqual(copies, ["empty target"]);

for (const ignored of ["c;?", "c;", "?", "c;!!!", `c;${globalThis.Buffer.from([0xff, 0xfe]).toString("base64")}`]) {
  await send(ignored);
  assert.deepEqual([copies, refused], [[], []], ignored);
}
await send(`c;${encode("x".repeat(1_100_000))}`);
assert.equal(copies.length, 0);
assert.match(refused[0], /1 MB/);

// Only shortly after typing in the same terminal; following the mouse does not count.
now += 5001;
noteTyping(terminal, "\x1b[<35;10;4M");
noteTyping(undefined, "y");
await send(`c;${encode("late")}`);
assert.equal(copies.length, 0);
assert.match(refused[0], /not typed/);
noteTyping(terminal, "\x1b[<0;10;4m");
await send(`c;${encode("after a click")}`);
assert.deepEqual(copies, ["after a click"]);

// A flood writes one at a time and keeps only the newest text.
finish = undefined;
copies = [];
for (const text of ["1", "2", "3", "4"]) osc(`c;${encode(text)}`);
assert.deepEqual(copies, ["1"]);
finish(); await new Promise((resolve) => setTimeout(resolve));
assert.deepEqual(copies, ["1", "4"]);
