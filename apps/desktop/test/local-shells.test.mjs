// One list of shells for every menu. The Unix commands are in it before they are on the computer.
import assert from "node:assert/strict";

const PROGRAM = "C:\\data\\unix-commands\\busybox.exe";
let here = false;
let refusal = null;
const calls = [];
globalThis.window = { __TAURI_INTERNALS__: { invoke: async (command) => {
  calls.push(command);
  if (command === "terminal_list_shells") return [{ shell: "cmd", path: "C:\\cmd.exe" }, here ? { shell: "unix-commands", path: PROGRAM } : { shell: "unix-commands", path: null, download: 683520 }];
  if (refusal) throw refusal;
  here = command === "unix_commands_install";
} } };
const { localShells, shellName } = await import("../src/local-shells.ts");
const unix = () => localShells.all().shells.find(({ shell }) => shell === "unix-commands");

assert.deepEqual(localShells.all(), { shells: [], unixCommands: null });
await localShells.look();
assert.deepEqual(localShells.all().shells.map(({ shell }) => shellName(shell)), ["cmd", "Unix commands"]);
assert.deepEqual([unix().path, unix().download], [null, 683520]);

// Every menu hears of the start and of the end, and the end already has the new list.
const heard = [];
const stop = localShells.subscribe(() => heard.push([localShells.all().unixCommands, unix().path]));
const getting = localShells.getUnixCommands();
assert.equal(localShells.all().unixCommands, "downloading");
await getting;
assert.deepEqual(heard, [["downloading", null], ["downloading", PROGRAM], [null, PROGRAM]]);
stop();

refusal = "Close the terminals that use the Unix commands, then try again.";
await assert.rejects(localShells.removeUnixCommands(), (reason) => reason === refusal);
assert.deepEqual([localShells.all().unixCommands, unix().path], [null, PROGRAM]);
refusal = null;
await localShells.removeUnixCommands();
assert.deepEqual([localShells.all().unixCommands, unix().path], [null, null]);

// Two clicks wait for one download, and both hear why it failed.
refusal = "The Unix commands could not be downloaded from frippery.org: it did not answer in time.";
const clicks = await Promise.allSettled([localShells.getUnixCommands(), localShells.getUnixCommands()]);
assert.deepEqual(clicks.map(({ reason }) => reason), [refusal, refusal]);
assert.deepEqual([localShells.all().unixCommands, unix().path], [null, null]);
assert.equal(heard.length, 3);
assert.deepEqual(calls.filter((command) => command !== "terminal_list_shells"), ["unix_commands_install", "unix_commands_remove", "unix_commands_remove", "unix_commands_install"]);
globalThis.console.log("The list of shells follows the Unix commands.");
