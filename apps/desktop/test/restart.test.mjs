// Tabs kept for a restart open once, and never after a restart that did not happen.
import assert from "node:assert/strict";

const stored = new Map();
globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => void stored.set(key, value) };
let starts = 0;
const start = () => import(`../src/restart.ts?start=${starts += 1}`);

const first = await start();
assert.equal(first.TABS_FROM_RESTART, null);
first.keepTabsForRestart([{ savedId: "a", label: "A" }]);
assert.equal((await start()).TABS_FROM_RESTART, '[{"savedId":"a","label":"A"}]');
const third = await start();
assert.equal(third.TABS_FROM_RESTART, null, "only once");

third.keepTabsForRestart([]);
assert.equal((await start()).TABS_FROM_RESTART, "[]", "a restart without tabs is still a restart");

third.keepTabsForRestart([{ label: "shell" }]);
third.forgetTabsForRestart();
assert.equal((await start()).TABS_FROM_RESTART, null);
globalThis.console.log("restart tests passed");
