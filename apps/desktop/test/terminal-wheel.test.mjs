import assert from "node:assert/strict";
import { wheelLines } from "../src/terminal-wheel.ts";

const lines = wheelLines(() => 20, () => 24);
const roll = (deltaY, deltaMode = 0) => lines({ deltaY, deltaMode });

// A touchpad sends many small steps. Together they are whole lines.
assert.deepEqual([roll(-8), roll(-8), roll(-8), roll(-8), roll(-8)], [-0, -0, -1, -0, -1].map((n) => n));
// Turning around starts at once, without the rest of the other direction.
roll(-15);
assert.equal(roll(20), 1);
// A mouse wheel counts in lines, some in pages.
assert.equal(roll(3, 1), 3);
assert.equal(roll(-1, 2), -24);
