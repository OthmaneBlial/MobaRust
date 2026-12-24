import assert from "node:assert/strict";
import { diffLines, groupRuns, outcome, runOnHosts, toJson, toTsv } from "../src/run-on-hosts.ts";

const { AbortController } = globalThis;
const good = (stdout = "ok\n") => ({ stdout, stderr: "", exitCode: 0, truncated: false, timedOut: false, durationMs: 5 });
const go = async (ids, options, run) => {
  const last = new Map();
  let now = 0;
  let most = 0;
  await runOnHosts(ids, {
    atOnce: 2, stopOnFailure: false, signal: new AbortController().signal, ...options,
    onChange: (change) => last.set(change.id, change),
    run: async (id) => { most = Math.max(most, now += 1); try { await null; return await run(id); } finally { now -= 1; } },
  });
  return { states: [...last.values()].map(({ state }) => state), last, most };
};

const all = await go(["a", "b", "c", "d", "e"], {}, async () => good());
assert.deepEqual(all.states, ["done", "done", "done", "done", "done"]);
assert.equal(all.most, 2);

const stopped = await go(["a", "b", "c"], { atOnce: 1, stopOnFailure: true }, async (id) => id === "b" ? { ...good(), exitCode: 3 } : good());
assert.deepEqual(stopped.states, ["done", "done", "skipped"]);
const thrown = await go(["a", "b"], { atOnce: 1, stopOnFailure: true }, async () => { throw new Error("no route"); });
assert.deepEqual([...thrown.last.values()].map(outcome), ["no route", "Not run"]);
const went = await go(["a", "b"], { atOnce: 1 }, async () => { throw new Error("no route"); });
assert.deepEqual(went.states, ["failed", "failed"]);
const abort = new AbortController();
assert.deepEqual((await go(["a", "b"], { atOnce: 1, signal: abort.signal }, async () => { abort.abort(); return good(); })).states, ["done", "skipped"]);

const run = (id, output, state = "done") => ({ id, state, output });
const groups = groupRuns([run("a", good("one")), run("b", good("two\n")), run("c", good("two")), run("d", undefined, "waiting")]);
assert.deepEqual(groups.map(({ ids }) => ids), [["b", "c"], ["a"]]);
assert.equal(outcome(run("a", { ...good(), exitCode: null, signal: "KILL" })), "Ended by KILL");
assert.equal(outcome(run("a", { ...good(), exitCode: null, timedOut: true })), "Stopped at the time limit");

assert.deepEqual(diffLines("a\nb\nc", "a\nx\nc").map(({ kind, text }) => kind[0] + text), ["sa", "rb", "ax", "sc"]);
assert.equal(diffLines("a\n".repeat(2000), "a"), null);

const hosts = [{ name: "=cmd", address: "u@h:22", run: run("a", good("one\ttwo\nthree\n")) }];
assert.equal(toTsv(hosts).split("\n")[1], "'=cmd\tu@h:22\tOK\t0\t5\tone\\ttwo\\nthree\t");
assert.equal(JSON.parse(toJson("uptime", hosts)).hosts[0].stdout, "one\ttwo\nthree\n");
