import assert from "node:assert/strict";
import xterm from "@xterm/xterm";
import { connectedAgain, endOf, startAgain } from "../src/connect-again.ts";
import { terminalBufferText } from "../src/terminal-output.ts";
import { placeOf } from "../src/pane-place.ts";
import { whereOf } from "../src/where.ts";
import { connectionName, droppedTab, reopenOf } from "../src/workspace-terminal.ts";

const screen = () => {
  const terminal = new xterm.Terminal({ cols: 40, rows: 6, scrollback: 100, allowProposedApi: true, cursorStyle: "bar" });
  const print = (text) => new Promise((done) => terminal.write(text, done));
  return { terminal, print, text: () => terminalBufferText(terminal.buffer.active).trimEnd(), hidden: () => terminal._core.coreService.isCursorHidden };
};
const fresh = screen().terminal.modes;

// The connection drops while a full-screen program runs: its screen, keys, mouse and margins do not stay.
{
  const { terminal, print, text, hidden } = screen();
  await print("$ ls\r\nnotes.txt\r\n$ vim notes.txt\r\n");
  await print("\x1b[?1049h\x1b[?1h\x1b=\x1b[?1002;1006h\x1b[?1004h\x1b[?2004h\x1b[4h\x1b[?6h\x1b[?7l\x1b[?25l\x1b[2;4r\x1b[2 q\x1b[41mvim\r\nSession ended.\r\n");
  assert.equal(terminal.buffer.active.type, "alternate");
  assert.notDeepEqual(terminal.modes, fresh);
  startAgain(terminal, false);
  await print("$ \x1b[31mred");
  assert.equal(terminal.buffer.active.type, "normal");
  assert.equal(text(), "$ ls\nnotes.txt\n$ vim notes.txt\n\nReconnected.\n$ red");
  assert.deepEqual(terminal.modes, fresh);
  assert.equal(hidden(), false);
  assert.deepEqual([terminal.options.cursorStyle, terminal.options.cursorBlink], ["bar", false]);
  const cell = terminal.buffer.active.getLine(terminal.buffer.active.baseY + terminal.buffer.active.cursorY).getCell(0);
  assert.ok(cell.isBgDefault(), "the color of the last program is gone");
  // Without its margins, long output scrolls the whole screen into the scrollback.
  await print("\r\n" + Array.from({ length: 30 }, (_, line) => `line ${line}`).join("\r\n"));
  assert.match(text(), /^\$ ls\n[^]*line 0\n[^]*line 29$/);
  terminal.dispose();
}

// In a plain shell the old text stays as it is, also with a long scrollback.
{
  const { terminal, print, text } = screen();
  const lines = Array.from({ length: 50 }, (_, line) => `row ${line}`);
  await print(lines.join("\r\n") + "\r\n\r\nSession ended.\r\n");
  startAgain(terminal, true);
  await print("$ ");
  assert.equal(text(), [...lines, "", "Session ended.", "", "Reconnected.", "$"].join("\n"));
  assert.equal(terminal.options.cursorBlink, true);
  terminal.dispose();
}

// Half a sequence does nothing, and leftovers below the cursor do not mix with what follows.
{
  const { terminal, print, text } = screen();
  terminal.onTitleChange((title) => assert.fail(`the half title “${title}” was used`));
  await print("one\r\ntwo\r\nthree\x1b[2;1H\x1b]0;half a tit");
  startAgain(terminal, true);
  await print("$ ");
  assert.equal(text(), "one\n\nReconnected.\n$");
  terminal.dispose();
}

// The bar: only where the user has something to do or to wait for.
const over = (remoteProtocol, status, connectingAgain) => endOf({ remoteProtocol, status, connectingAgain });
assert.equal(over("ssh", "connected"), undefined);
assert.equal(over("ssh", "starting"), undefined);
assert.equal(over("ssh", "reconnecting"), undefined, "SSH tries by itself");
assert.deepEqual(over("telnet", "reconnecting"), { failed: false, busy: true });
assert.deepEqual(over("ssh", "closed"), { failed: false, busy: false });
assert.deepEqual(over("serial", "error"), { failed: true, busy: false });
assert.deepEqual(over(null, "error", true), { failed: true, busy: true });

// The tab stays the same one, with the choices of the user and a new session.
const old = { id: "tab", instanceKey: 1, label: "my router", pinnedLabel: true, pinned: true, color: "amber", highlight: "log", detached: { cols: 90, rows: 30 }, status: "error", connectingAgain: true, remoteSessionId: "old", remoteProtocol: "ssh", localTarget: { type: "default" } };
const next = { id: "other", instanceKey: 2, label: "admin@router", status: "starting", remoteSessionId: "new", remoteProtocol: "ssh", remoteHost: "router", localTarget: { type: "default" } };
assert.deepEqual(connectedAgain(old, next), { ...next, id: "tab", label: "my router", pinnedLabel: true, pinned: true, color: "amber", highlight: "log", detached: { cols: 90, rows: 30 } });
assert.equal(connectedAgain({ ...old, pinnedLabel: undefined }, next).label, "admin@router", "a title of the old shell does not stay");

// Every terminal can be opened again.
assert.deepEqual(reopenOf({ remoteProtocol: null, localTarget: { type: "default" }, label: "zsh" }), { kind: "local", target: { type: "default" }, label: "zsh", savedId: undefined });
assert.equal(reopenOf({ remoteProtocol: "telnet", localTarget: { type: "default" }, label: "sw" }), undefined);
const telnet = { remoteProtocol: "telnet", remoteHost: "switch", label: "Telnet · switch", localTarget: { type: "default" }, reopen: { kind: "telnet", label: "Telnet · switch", request: { host: "switch", port: 2023 } } };
const serial = { remoteProtocol: "serial", remoteHost: "/dev/ttyUSB0", label: "Serial · /dev/ttyUSB0", localTarget: { type: "default" }, reopen: { kind: "serial", label: "Serial · /dev/ttyUSB0", request: { device: "/dev/ttyUSB0" } } };
assert.equal(reopenOf(telnet), telnet.reopen);
// They are named and placed as before.
assert.deepEqual([telnet, serial].map(connectionName), ["switch", "/dev/ttyUSB0"]);
assert.deepEqual([telnet, serial].map(placeOf), ["switch:2023", "/dev/ttyUSB0"]);
assert.equal(placeOf({ ...telnet, reopen: { ...telnet.reopen, request: { host: "switch", port: 23 } } }), "switch");
assert.deepEqual([telnet, serial].map((tab) => whereOf(tab, undefined).who), ["switch", "/dev/ttyUSB0"]);

// A session from the list still takes over its ended tab, the one on screen first.
const ended = [{ id: "a", savedId: "s", remoteProtocol: "ssh", status: "closed" }, { id: "b", savedId: "s", remoteProtocol: "ssh", status: "error" }];
assert.equal(droppedTab(ended, "s", "b").id, "b");
assert.equal(droppedTab(ended, "s", "x").id, "a");
assert.equal(droppedTab(ended, undefined, "a"), undefined);
