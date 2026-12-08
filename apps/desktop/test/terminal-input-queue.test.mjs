import assert from "node:assert/strict";
import console from "node:console";
import { setImmediate } from "node:timers";
import xterm from "@xterm/xterm";
import { listenTerminalInput, TerminalInputQueue } from "../src/terminal-input.ts";
import { pinMacroTargets, macroTargetsStillBound } from "../src/macro-recording.ts";

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
};
const tick = () => new Promise(resolve => setImmediate(resolve));

// Exercise the pinned xterm implementation rather than assuming onData is keyboard-only.
const terminal = new xterm.Terminal();
const origins = [];
const listener = listenTerminalInput(terminal, (data, origin) => origins.push([data, origin]));
terminal.input("typed é", true);
terminal.input("terminal reply", false);
terminal.input("typed 水", true);
listener.dispose();
terminal.input("after disposal", true);
terminal.dispose();
assert.deepEqual(origins, [["typed é", true], ["terminal reply", false], ["typed 水", true]]);

// A paste, keystroke and macro share one FIFO, while another pane stays usable.
const queue = new TerminalInputQueue();
const gate = deferred();
const sent = [];
const paneBinding = { workspaceId: "pane", generation: 1 };
const paste = queue.enqueue("pane", "paste", () => { sent.push("paste"); return gate.promise; });
const key = queue.enqueue("pane", "key", async data => { sent.push(data); }, undefined, paneBinding);
const macro = queue.enqueue("pane", "macro", async () => { sent.push("macro"); });
const laterKey = queue.enqueue("pane", "later key", async data => { sent.push(data); }, undefined, paneBinding);
await queue.enqueue("other", "key", async () => { sent.push("other"); });
assert.equal(queue.hasPendingWrites("pane"), true);
assert.equal(queue.hasPendingWrites("other"), false);
assert.deepEqual(sent, ["paste", "other"]);
gate.resolve();
await Promise.all([paste, key, macro, laterKey]);
assert.equal(queue.hasPendingWrites("pane"), false);
assert.deepEqual(sent, ["paste", "other", "key", "macro", "later key"]);

// Fast typing can deliver hundreds of xterm input events before a slow IPC
// write finishes. The command should reach both recipients in full and in order.
const burst = new TerminalInputQueue();
const burstGate = deferred();
const burstRecipients = ["slow", "fast"];
const burstText = `printf '%s' '${"café 水 ".repeat(40)}'\r`;
const burstSent = new Map(burstRecipients.map(id => [id, []]));
const burstWrites = [];
for (const char of burstText) {
  for (const id of burstRecipients) {
    burstWrites.push(burst.enqueue(id, char, async (chunk) => {
      const output = burstSent.get(id);
      output.push(chunk);
      if (id === "slow" && output.length === 1) await burstGate.promise;
    }, undefined, { workspaceId: id, generation: 1, broadcast: burstRecipients }));
  }
  if (burstWrites.length === burstRecipients.length) await tick();
}
const burstResults = Promise.allSettled(burstWrites);
burstGate.resolve();
assert.ok((await burstResults).every(result => result.status === "fulfilled"), "rapid typing must not overflow the write count");
for (const chunks of burstSent.values()) {
  assert.equal(chunks.join(""), burstText);
  assert.equal(chunks.length, 2);
}

// An uncertain write cancels its followers rather than sending a command tail.
const failed = deferred();
const first = queue.enqueue("pane", "first", () => failed.promise);
const follower = queue.enqueue("pane", "tail", async () => { assert.fail("sent a command tail after failure"); });
const failures = Promise.allSettled([first, follower]);
failed.reject(new Error("delivery uncertain"));
assert.ok((await failures).every(result => result.status === "rejected"));
assert.equal(queue.hasPendingWrites("pane"), false);
await queue.enqueue("pane", "reviewed retry", async () => {});

// A reconnect can keep its native ID. Recheck the generation when dispatching.
const ids = new Map([["workspace", "native"]]);
const generations = new Map([["workspace", 1]]);
const binding = pinMacroTargets(["workspace"], ids, generations);
const reconnectGate = deferred();
const busy = queue.enqueue("native", "busy", () => reconnectGate.promise);
const stale = queue.enqueue("native", "old input", async () => {
  if (!macroTargetsStillBound(binding, ids, generations)) throw new Error("terminal changed");
  assert.fail("sent stale input after reconnect");
});
const staleResult = Promise.allSettled([busy, stale]);
generations.set("workspace", 2);
reconnectGate.resolve();
assert.equal((await staleResult)[1].status, "rejected");

// Cancel must still apply while a macro action waits behind an input write.
let cancelled = false;
const cancelGate = deferred();
const held = queue.enqueue("macro", "held", () => cancelGate.promise);
const action = queue.enqueue("macro", "command", async () => {
  if (cancelled) throw new Error("cancelled");
  assert.fail("sent a cancelled queued action");
});
const cancelledResult = Promise.allSettled([held, action]);
cancelled = true;
cancelGate.resolve();
assert.equal((await cancelledResult)[1].status, "rejected");

// Reusing the same recipients starts a distinct broadcast from the retired queue.
const broadcastGate = deferred();
const recipients = ["pane", "other"];
let activeRecipients = recipients;
const inFlightBroadcast = queue.enqueue("pane", "a", () => broadcastGate.promise);
const oldBroadcast = queue.enqueue("pane", "b", async () => {
  assert.fail("sent queued input from a retired broadcast");
}, () => activeRecipients === recipients, { ...paneBinding, broadcast: recipients });
activeRecipients = null;
activeRecipients = [...recipients];
let nextBroadcastSent = "";
const newBroadcast = queue.enqueue("pane", "c", async data => { nextBroadcastSent = data; }, undefined, { ...paneBinding, broadcast: activeRecipients });
broadcastGate.resolve();
await Promise.all([inFlightBroadcast, oldBroadcast, newBroadcast]);
assert.equal(nextBroadcastSent, "c");

// Byte pressure uses UTF-8 bytes, not JS string length. Overflow cancels queued
// input, but the one write already in flight can have been partially delivered.
for (const limit of ["bytes", "count"]) {
  const limited = new TerminalInputQueue();
  const blocked = deferred();
  let dispatched = 0;
  const writes = [limited.enqueue("busy", "x", () => { dispatched++; return blocked.promise; })];
  await tick();
  if (limit === "bytes") {
    writes.push(limited.enqueue("busy", "😀".repeat(262143), async () => { dispatched++; }));
    writes.push(limited.enqueue("busy", "😀", async () => { dispatched++; }));
  } else {
    for (let i = 0; i < 128; i++) writes.push(limited.enqueue("busy", "x", async () => { dispatched++; }));
  }
  const results = Promise.allSettled(writes);
  blocked.resolve();
  const settled = await results;
  assert.equal(dispatched, 1, limit);
  assert.equal(settled[0].status, "fulfilled");
  assert.ok(settled.slice(1).every(result => result.status === "rejected"), limit);
  await limited.enqueue("busy", "fresh input", async () => {});
}
assert.equal((await Promise.allSettled([
  queue.enqueue("oversized", "x".repeat(1024 * 1024 + 1), async () => assert.fail("sent oversized input")),
]))[0].status, "rejected");
console.log("terminal input queue: ordering, independent panes, failure, reconnect and bounds passed");
