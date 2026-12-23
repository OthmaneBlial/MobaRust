import assert from "node:assert/strict";
import { addPromptMarks, promptMarks } from "../src/terminal-marks.ts";

// A small stand-in for the terminal: lines of text, a cursor and markers.
function terminal(rows = 4, scrollback = 100) {
  const lines = [""];
  const markers = [];
  let osc;
  const failed = [];
  const buffer = {
    type: "normal", viewportY: 0,
    get length() { return lines.length; },
    get baseY() { return Math.max(0, lines.length - rows); },
    get cursorY() { return lines.length - 1 - this.baseY; },
    get cursorX() { return lines.at(-1).length; },
    getLine: (index) => lines[index] === undefined ? undefined : { isWrapped: false, translateToString: (_trim, from, to) => lines[index].slice(from, to).trimEnd() },
  };
  const mark = (offset) => { const marker = { line: lines.length - 1 + offset, isDisposed: false, dispose() { this.isDisposed = true; this.line = -1; } }; markers.push(marker); return marker; };
  const fake = {
    rows, options: { scrollback }, buffer: { active: buffer, normal: buffer }, registerMarker: mark,
    registerDecoration: ({ marker }) => { failed.push(marker.line); },
    parser: { registerOscHandler: (id, handler) => { assert.equal(id, 133); osc = handler; return { dispose() {} }; } },
    scrollToLine: (line) => { buffer.viewportY = Math.min(line, buffer.baseY); },
  };
  addPromptMarks(fake);
  return {
    marks: promptMarks(fake), buffer, failed, markers, osc: (data) => osc(data),
    print(text) { const [first, ...rest] = text.split("\n"); lines[lines.length - 1] += first; lines.push(...rest); },
    run(command, output, code) { this.osc("A"); this.print(`$ ${command}\n`); this.osc("C"); this.print(output); this.osc(`D;${code}`); },
  };
}

const shell = terminal();
assert.equal(shell.marks.lastOutput(), null, "nothing is known before the shell says so");
assert.equal(shell.marks.jump(-1), false);
shell.run("ls", "a\nb\n", 0);
assert.equal(shell.marks.lastOutput(), "a\nb");
shell.run("false", "", 1);
assert.equal(shell.marks.lastOutput(), "");
shell.run("printf x", "x", 0);
assert.equal(shell.marks.lastOutput(), "x", "output without a last line break");
assert.deepEqual(shell.failed, [3], "only the prompt of the failed command");

// An empty line reports the old exit code again: it must not mark anything.
shell.osc("A"); shell.osc("A"); shell.print("\n"); shell.osc("D;1"); shell.osc("A");
assert.equal(shell.failed.length, 1);
assert.equal(shell.markers.filter((marker) => !marker.isDisposed).length, 3 + 2 + 2, "one mark for each prompt and two for the last output");

// Jumping goes by the top of the view.
shell.run("seq", "1\n2\n3\n4\n5\n6\n", 0);
shell.buffer.viewportY = shell.buffer.baseY;
const jumps = [];
for (const direction of [-1, -1, -1, 1]) { assert.equal(shell.marks.jump(direction), true); jumps.push(shell.buffer.viewportY); }
assert.deepEqual(jumps, [6, 5, 4, 5]);

// A running command gives what it printed so far.
shell.osc("A"); shell.print("$ tail\n"); shell.osc("C"); shell.print("one\ntwo\n");
assert.equal(shell.marks.lastOutput(), "one\ntwo");
// Its beginning is gone: from the top of the screen after clearing, from the oldest line in a full buffer.
shell.markers.at(-1).dispose();
assert.equal(shell.marks.lastOutput(), "$ tail\none\ntwo");
const full = terminal(2, 1);
full.osc("A"); full.print("$ x\n"); full.osc("C"); full.print("1\n2\n"); full.markers.at(-1).dispose();
assert.equal(full.marks.lastOutput(), "$ x\n1\n2");

// Full-screen programs draw their own prompts.
shell.buffer.type = "alternate";
const before = shell.markers.length;
shell.osc("A"); shell.osc("C"); shell.osc("D;1");
assert.equal(shell.markers.length, before);
