import assert from "node:assert/strict";
import { hiddenCharacters, pasteLines, pasteParts, removeHiddenCharacters, shouldConfirmTerminalPaste } from "../src/terminal-paste.ts";
import { prepareTerminalPaste } from "../src/terminal-input.ts";

// Characters nobody can see are named, counted and can be taken out.
const trick = "rm\u200b -rf\u00a0/tmp\u202e # \u001b[31mx";
assert.deepEqual([...hiddenCharacters(trick)], [["zero-width space", 1], ["non-breaking space", 1], ["right-to-left override", 1], ["escape", 1]]);
assert.equal(removeHiddenCharacters(trick), "rm -rf /tmp # [31mx");
assert.equal(shouldConfirmTerminalPaste("ls\u200b", true), true);
assert.equal(shouldConfirmTerminalPaste("ls\u200b", false), false);
assert.deepEqual([...hiddenCharacters("a\u0007\u0010\u{e0041}\ufeff")], [["bell", 1], ["Ctrl+P", 1], ["U+E0041", 1], ["byte order mark", 1]]);

// Tabs, accents, other scripts and emoji are ordinary text.
for (const plain of ["a\tb", "d\u00e9j\u00e0 e\u0301", "\u65e5\u672c\u8a9e \u0627\u0644\u0639\u0631\u0628\u064a\u0629", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467} \u2764\ufe0f 1\ufe0f\u20e3 \u{1f44d}\u{1f3fd}"]) {
  assert.equal(shouldConfirmTerminalPaste(plain, true), false, plain);
  assert.equal(removeHiddenCharacters(plain), plain);
}

// Every kind of line break counts; a last one is remembered, not shown as an empty line.
assert.deepEqual(pasteLines("a\r\nb\rc\n\u2028d"), { lines: ["a", "b", "c", "", "d"], endsWithBreak: false });
assert.deepEqual(pasteLines("ls\n"), { lines: ["ls"], endsWithBreak: true });
assert.deepEqual(pasteLines("\n"), { lines: [""], endsWithBreak: true });
assert.deepEqual(pasteParts("a\tb\u200bc"), [{ text: "a" }, { short: "\u21e5", name: "tab" }, { text: "b" }, { short: "ZWSP", name: "zero-width space" }, { text: "c" }]);

// Pasted text cannot end the paste itself, not even once the inner code is taken out.
const framed = prepareTerminalPaste("a\x1b[201~b\x1b[20\x1b[201~1~\x9b201~c", true);
assert.equal(framed, "\x1b[200~abc\x1b[201~");
assert.equal(prepareTerminalPaste("a\x1b[201~", false), "a\x1b[201~");
