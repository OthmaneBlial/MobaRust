import assert from "node:assert/strict";
import { focusConnectedTerminal, wrapDialogTab } from "../src/terminal-focus.ts";

// DOM ownership boundary; native keyboard acceptance is checked separately.
const frames = [];
globalThis.window = { requestAnimationFrame: callback => frames.push(callback) };
let modal = null;
let editable = false;
let inTerminal = false;
let hidden = false;
let selected = true;
let focused = 0;
const host = { isConnected: true, closest: () => hidden };
globalThis.document = { querySelector: () => modal, activeElement: { matches: () => editable, closest: () => inTerminal } };
const terminal = { element: host, focus: () => focused++ };
const attempt = () => focusConnectedTerminal(terminal, () => selected);
attempt();
assert.equal(focused, 0, "wait for the render before changing focus");
frames.shift()();
assert.equal(focused, 1, "the ready selected terminal receives focus");

for (const blocked of ["modal", "editable", "hidden", "removed", "selection changed"]) {
  attempt();
  if (blocked === "modal") modal = {};
  if (blocked === "editable") editable = true;
  if (blocked === "hidden") hidden = true;
  if (blocked === "removed") host.isConnected = false;
  if (blocked === "selection changed") selected = false;
  frames.shift()();
  assert.equal(focused, 1, `do not take focus after ${blocked}`);
  modal = null; editable = false; hidden = false; host.isConnected = true; selected = true;
}
editable = true;
inTerminal = true;
attempt();
frames.shift()();
assert.equal(focused, 2, "an already focused terminal input may stay focused");

const stop = (options = {}) => ({
  tabIndex: 0,
  matches: () => options.disabled,
  getClientRects: () => options.hidden ? [] : [{}],
  focus() { globalThis.document.activeElement = this; },
});
globalThis.getComputedStyle = () => ({ visibility: "visible" });
const first = stop();
const middle = stop();
const last = stop();
const dialog = { querySelectorAll: () => [stop({ hidden: true }), first, middle, last, stop({ disabled: true })] };
let prevented = false;
const tab = (shiftKey, extra = {}) => {
  prevented = false;
  wrapDialogTab({ key: "Tab", shiftKey, preventDefault: () => { prevented = true; }, ...extra }, dialog);
};
first.focus();
tab(true);
assert.equal(globalThis.document.activeElement, last);
assert.ok(prevented);
tab(false, { ctrlKey: true });
assert.equal(globalThis.document.activeElement, last);
assert.ok(!prevented);
tab(false);
assert.equal(globalThis.document.activeElement, first);
assert.ok(prevented);
middle.focus();
tab(false);
assert.ok(!prevented, "the browser moves focus between interior controls");
