import assert from "node:assert/strict";
import { createUnseenOutput } from "../src/unseen-output.ts";

const reports = [];
const output = createUnseenOutput((tabs) => reports.push([...tabs].join(" ")));

output.show(["a", "b"]);
output.printed("a"); // On screen.
output.printed("c");
output.printed("c"); // One report for each stay in the background.
output.printed("d");
output.show(["c"]);
output.printed("c");
output.show(["c", "d"]);
output.show(["a"]);
output.printed("c");
assert.deepEqual(reports, ["c", "c d", "d", "", "c"]);
