import assert from "node:assert/strict";
import { cellRuns, highlightColor } from "../src/terminal-highlight.ts";

const unit = (row, column, width = 1, plain = true) => ({ row, column, width, plain });

// "é日😀x": one unit, one wide unit, a pair in one wide cell, one unit.
const line = [unit(0, 0), unit(0, 1, 2), unit(0, 3, 2), unit(0, 3, 2), unit(0, 5)];
assert.deepEqual(cellRuns(line, 0, 5, true), [{ row: 0, x: 0, width: 6 }]);
assert.deepEqual(cellRuns(line, 2, 4, true), [{ row: 0, x: 3, width: 2 }]);

// A part the program colored itself splits the match, and a wrapped word goes on below.
const wrapped = [unit(0, 8), unit(0, 9, 1, false), unit(1, 0), unit(1, 1)];
assert.deepEqual(cellRuns(wrapped, 0, 4, true), [{ row: 0, x: 8, width: 1 }, { row: 1, x: 0, width: 2 }]);
assert.deepEqual(cellRuns([unit(0, 0, 1, false)], 0, 1, true), []);

assert.equal(highlightColor("#ff8800", {}), "#ff8800");
assert.equal(highlightColor("gray", { brightBlack: "#777777" }), "#777777");
assert.equal(highlightColor("red", { red: "#aa0000" }), "#aa0000");
