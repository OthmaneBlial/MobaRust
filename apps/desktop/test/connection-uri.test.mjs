import assert from "node:assert/strict";
import { parseQuickConnectUri as parse } from "../src/connection-uri.ts";
import { createWheelZoom } from "../src/terminal-zoom.ts";

const read = (value, protocol) => Object.values(parse(value, protocol));
assert.deepEqual(read("ops@build.example"), ["ssh", "build.example", 22, "ops"]);
assert.deepEqual(read(" build.example:2222 "), ["ssh", "build.example", 2222, ""]);
assert.deepEqual(read("127.0.0.1"), ["ssh", "127.0.0.1", 22, ""]);
assert.deepEqual(read("::1"), ["ssh", "::1", 22, ""]);
assert.deepEqual(read("ops@[::1]:2200"), ["ssh", "::1", 2200, "ops"]);
assert.deepEqual(read("ftp://ops@files.example"), ["ftp", "files.example", 21, "ops"]);
assert.deepEqual(read("ftps://files.example"), ["ftp", "files.example", 990, ""]);
// A plain host keeps the protocol already chosen; a scheme overrides it.
assert.deepEqual(read("ops@switch.example", "telnet"), ["telnet", "switch.example", 23, "ops"]);
assert.deepEqual(read("rdp://admin@desk.example", "ssh"), ["rdp", "desk.example", 3389, "admin"]);
assert.deepEqual(read("vnc://screen.example"), ["vnc", "screen.example", 5900, ""]);
for (const invalid of ["", "two words", "http://build.example", "ssh://ops:secret@build.example", "ssh://build.example/path", "host:70000"]) {
  assert.throws(() => parse(invalid), undefined, invalid);
}

const steps = [];
const zoom = createWheelZoom(false, (action) => steps.push(action));
const wheel = (deltaY, extra = {}) => {
  let handled = false;
  zoom({ deltaY, deltaMode: 0, ctrlKey: true, metaKey: false, preventDefault: () => { handled = true; }, stopPropagation() {}, ...extra });
  return handled;
};
assert.equal(wheel(100, { ctrlKey: false }), false);
assert.equal(wheel(-100), true);
wheel(3, { deltaMode: 1 });
assert.deepEqual(steps, ["increase", "decrease"]);
// Small trackpad moves add up instead of jumping one size each.
for (let index = 0; index < 5; index += 1) wheel(-10);
assert.deepEqual(steps, ["increase", "decrease", "increase"]);
