import assert from "node:assert/strict";
import xterm from "@xterm/xterm";
import { terminalBufferText } from "../src/terminal-output.ts";

const terminal = new xterm.Terminal({ cols: 5, rows: 8, allowProposedApi: true });
assert.equal(terminalBufferText(terminal.buffer.active), "");
await new Promise(resolve => terminal.write("\x1b[32mcafé水abc\x1b[0m\r\n\r\nnext 🦀\r\n", resolve));
assert.equal(terminalBufferText(terminal.buffer.active), "café水abc\n\nnext 🦀\n");
terminal.dispose();
