import assert from "node:assert/strict";

// The real terminal without a page: only drawing and selecting need one.
globalThis.window = globalThis.self = globalThis;
const { default: xterm } = await import("@xterm/xterm");
const { dropLostDecorations } = await import("../src/terminal-drawing.ts");
const { addTerminalSearch, findInLines, MAX_MATCHES, terminalSearch } = await import("../src/terminal-search.ts");

const query = (text, options = {}) => ({ text, regex: false, caseSensitive: false, ...options });

// Text is searched as it is written, an expression as an expression. Nothing matches empty text.
assert.deepEqual(await findInLines(query(" a.b "), ["a.b axb A.B"]), [[0, 0, 3], [0, 8, 11]]);
assert.deepEqual(await findInLines(query("A.B", { caseSensitive: true }), ["a.b axb A.B"]), [[0, 8, 11]]);
assert.deepEqual(await findInLines(query("^\\w+|x*", { regex: true }), ["one two", "", "😀 é"]), [[0, 0, 3]]);
await assert.rejects(findInLines(query("(", { regex: true }), []));
const newest = await findInLines(query(".", { regex: true }), ["b", "a".repeat(2 * MAX_MATCHES + 5)]);
assert.deepEqual([newest.length, newest.at(-1)], [MAX_MATCHES, [1, 2 * MAX_MATCHES + 4, 2 * MAX_MATCHES + 5]]);

const open = (options, find) => {
  const terminal = new xterm.Terminal({ cols: 20, rows: 5, scrollback: 20, allowProposedApi: true, ...options });
  let selected = "";
  terminal.select = (column, row, length) => { selected = `${row}:${column}+${length}`; };
  terminal.clearSelection = () => { selected = ""; };
  addTerminalSearch(terminal, find);
  dropLostDecorations(terminal);
  let result;
  const waiting = [];
  const search = terminalSearch(terminal);
  const next = () => new Promise((resolve) => waiting.push(resolve));
  const onResult = (value) => { result = value; waiting.splice(0).forEach((resolve) => resolve()); };
  return {
    terminal,
    selected: () => selected,
    marks: () => terminal._core._decorationService._decorations._array.map(({ marker, options: { x, width, backgroundColor } }) => `${marker.line}:${x}+${width}${backgroundColor === "#ff9a4d" ? "*" : ""}`),
    write: (text) => new Promise((resolve) => terminal.write(text, resolve)),
    async find(value) { const done = next(); search.find(value, onResult); await done; return result; },
    async move(step) { await search.move(step); return result; },
    async later() { await next(); return result; },
    stop: () => search.stop(),
  };
};

{
  const { find, later, marks, move, selected, stop, terminal, write } = open();
  await write("error one\r\n日本 error 😀 error\r\nlong line with an error at its end\r\nok");
  assert.deepEqual(await find(query("error")), { index: 0, count: 4 });
  assert.equal(selected(), "0:0+5");
  // Wide characters take two cells, and a match can go on in the next row.
  assert.deepEqual(marks().sort(), ["0:0+5*", "1:13+5", "1:5+5", "2:18+2", "3:0+3"]);
  assert.deepEqual(await move(-1), { index: 3, count: 4 });
  assert.equal(selected(), "2:18+5");
  assert.deepEqual(await move(1), { index: 0, count: 4 });
  assert.deepEqual(await move(1), { index: 1, count: 4 });
  // A longer text stays at the same place, and a wrong expression says why.
  assert.deepEqual(await find(query("error ")), { index: 1, count: 4 });
  assert.deepEqual(await find(query("error$", { regex: true })), { index: 0, count: 1 });
  const wrong = await find(query("(", { regex: true }));
  assert.equal(wrong.count, 0);
  assert.match(wrong.problem, /group/i);
  assert.equal(selected(), "");
  // One mark for matches that touch, and the current one on its own.
  await find(query(".", { regex: true }));
  assert.deepEqual(marks().filter((mark) => mark.startsWith("0:")).sort(), ["0:0+1*", "0:1+8"]);
  // New output is counted and does not move the current match.
  await find(query("error"));
  await move(1);
  const place = selected();
  await write("\r\nerror again");
  assert.deepEqual(await later(), { index: 1, count: 5 });
  assert.equal(selected(), place);
  // A program with a screen of its own is searched, then the text before it again.
  await write("\x1b[?1049h\x1b[Hone error");
  assert.equal((await later()).count, 1);
  await write("\x1b[?1049l");
  assert.equal((await later()).count, 5);
  terminal.resize(40, 5);
  assert.equal((await later()).count, 5);
  stop();
  await write("done");
  assert.deepEqual(marks(), []);
  assert.deepEqual(await find(query("  ")), { index: -1, count: 0 });
}

{
  // The view is at the end: the nearest match above it comes first. Lines that
  // drop out while the search runs do not shift the marks.
  let release;
  const slow = async (...asked) => { const found = await findInLines(...asked); await new Promise((resolve) => { release = resolve; }); return found; };
  const { find, marks, terminal, write } = open({}, slow);
  await write(Array.from({ length: 25 }, (_, line) => `line ${line}`).join("\r\n"));
  const found = find(query("line 19"));
  while (!release) await new Promise((resolve) => globalThis.setTimeout(resolve));
  await write("\r\nmore\r\nmore");
  release();
  assert.deepEqual(await found, { index: 0, count: 1 });
  assert.equal(terminal.buffer.active.getLine(17).translateToString(true), "line 19");
  assert.deepEqual(marks(), ["17:0+7*"]);
}

{
  // Clearing the screen leaves nothing behind.
  const { find, marks, write } = open({ rows: 24 });
  for (let loop = 0; loop < 5; loop += 1) {
    await write(`\x1b[H\x1b[2J\x1b[3J${"an error\r\n".repeat(20)}`);
    assert.equal((await find(query("error"))).count, 20);
    assert.equal(marks().length, 20);
  }
  await write("\x1b[H\x1b[2J");
  assert.deepEqual(marks(), []);
}
globalThis.process.exit();
