import assert from "node:assert/strict";
import { commandHistory, followTyping } from "../src/command-history.ts";

globalThis.window = globalThis;
globalThis.self = globalThis;
const { default: xterm } = await import("@xterm/xterm");
const open = () => new xterm.Terminal({ cols: 40, rows: 8, allowProposedApi: true });
let terminal = open();
const print = (text) => new Promise((resolve) => terminal.write(text, resolve));
/** The user types; the terminal shows `echo`, which is the same text unless told otherwise. */
const type = async (text, echo = text.replace("\r", "\r\n")) => {
  for (const [index, key] of [...text].entries()) {
    followTyping(terminal, key, "web-01");
    if (echo === text.replace("\r", "\r\n")) await print(key === "\r" ? "\r\n" : key);
    else if (index === [...text].length - 1) await print(echo);
  }
};
const key = async (data, echo = "") => { followTyping(terminal, data, "web-01"); await print(echo); };
const texts = () => commandHistory.all().map(({ text }) => text);
const since = async (action) => { commandHistory.clear(); await action(); return texts(); };
const PROMPT = "bob@web:~$ ";

// Newest first, each command once.
await print(PROMPT); await type("ls -la\r"); await print(`total 0\r\n${PROMPT}`);
await type("uptime\r"); await print(` 12:00 up\r\n${PROMPT}`); await type("ls -la\r");
assert.deepEqual(texts(), ["ls -la", "uptime"]);
assert.equal(commandHistory.all()[0].where, "web-01");

// Text without echo is never kept, whatever the program prints next.
for (const [question, answer] of [["Password: ", "\r\n"], ["Unlock> ", "\r\n"], ["Unlock> ", "ok\r\n"], ["Unlock> ", "******\r\n"], ["> ", " \r\n"]]) {
  assert.deepEqual(await since(async () => { await print(`\r\n${question}`); await type("hunter2\r", answer); }), [], question + answer);
}
assert.deepEqual(await since(async () => { await print("Unlock> "); for (const letter of "hunter2") await key(letter, "*"); await key("\r", "\r\n"); }), [], "stars");
assert.deepEqual(await since(async () => { await print("Unlock> "); for (const letter of "hunter2") await key(letter); await print("[1] done"); await key("\r", "\r\n"); }).then((list) => list.join().includes("hunter2")), false, "other output while typing");
// Answers are no commands, also when they can be read.
for (const question of ["login: ", "API token\uff1a", "Continue? [Y/n] ", "Password (shown): ", "", "   "]) {
  assert.deepEqual(await since(async () => { await print(`\r\n${question}`); await type("secret\r"); }), [], `question ${question}`);
}
assert.deepEqual(await since(async () => { await print(PROMPT); await type(" export KEY=1\r"); await print(PROMPT); await type("\r"); }), [], "a leading space, and nothing");

// The screen counts, not the keys: completion, recalled commands and corrections.
assert.deepEqual(await since(async () => { await print(PROMPT); await type("cd Doc"); await key("\t", "uments/"); await key("\r", "\r\n"); }), ["cd Documents/"]);
assert.deepEqual(await since(async () => { await print(PROMPT); await key("\x1b[A", "make test"); await key("\x7f", "\b \b"); await key("\r", "\r\n"); }), ["make tes"]);
assert.deepEqual(await since(async () => { await print(PROMPT); await type("rm -rf x"); await key("\x03", `^C\r\n${PROMPT}`); await type("ls\r"); }), ["ls"], "Ctrl+C");
// A slow server: the echo comes after Enter.
assert.deepEqual(await since(async () => { await print(PROMPT); await type("df -h\r", "df -h\r\nFilesystem\r\n"); }), ["df -h"]);
assert.deepEqual(await since(async () => { await print(PROMPT); await type("git"); await type(" status\r", " status\r\nclean\r\n"); }), ["git status"]);
// Typed while another command still ran.
assert.deepEqual(await since(async () => { terminal = open(); await print("working\r\n"); await type("ls -l"); await print(`\r\ndone\r\n${PROMPT}ls -l`); await type("a\r"); }), ["ls -la"]);

// Long commands, also with the cursor in an upper row when Enter is pressed.
const long = "docker run --rm --name web -p 8080:80 -v /srv/www:/usr/share/nginx/html nginx:alpine";
assert.deepEqual(await since(async () => { await print(PROMPT); await type(`${long}\r`); }), [long]);
assert.deepEqual(await since(async () => { await print(PROMPT); await type(long); await key("\x01", "\x1b[2A\x1b[12G"); await key("\r", "\n\r\n\r\r\n"); }), [long]);

// Prompts that change: on the right side, shortened after Enter, updated while typing.
assert.deepEqual(await since(async () => { await print(`${PROMPT}\x1b7\x1b[33Gmain *1\x1b8`); await type("git diff\r"); }), ["git diff"]);
assert.deepEqual(await since(async () => { await print("~/shop main > "); await type("make"); await key("\r", "\r\x1b[K> make\r\n"); }), ["make"]);
assert.deepEqual(await since(async () => { terminal = open(); await print("~/shop > "); await type("ma"); await print("\r\x1b[K~/shop main > ma"); await type("ke\r"); }), ["make"]);
// A pager and a picker leave the line without a line feed.
assert.deepEqual(await since(async () => { terminal = open(); await print(":"); await type("q", ""); await print(`\r\x1b[K${PROMPT}`); await type("ls\r"); }), ["ls"]);
assert.deepEqual(await since(async () => { await print(PROMPT); await key("\x12", "\r\n  a\r\n> "); await type("st"); await key("\r", `\r\x1b[K\x1b[2A${PROMPT}git status`); await key("\r", "\r\n"); }), ["git status"]);
// Full-screen programs, mouse reports and pastes.
assert.deepEqual(await since(async () => { await print(`${PROMPT}\x1b[?1049h> `); await type("secret\r"); await print("\x1b[?1049l"); }), []);
assert.deepEqual(await since(async () => { await print(`\r\n${PROMPT}`); await key("\x1b[<0;1;1M"); await key("\x1b[200~id\nwho\x1b[201~", "id\r\nwho"); await key("\r", "\r\n"); }).then((list) => list.includes("id")), false, "a pasted line break runs nothing");
assert.deepEqual(await since(async () => { await print(PROMPT); await key("\x1b[200~whoami\x1b[201~", "whoami"); await key("\r", "\r\n"); }), ["whoami"]);

// Off means off, and forgets.
commandHistory.clear();
await print(PROMPT); await type("id\r");
let changes = 0;
const stop = commandHistory.subscribe(() => { changes += 1; });
commandHistory.enable(false);
assert.deepEqual([texts(), changes], [[], 1]);
const stored = new Map();
globalThis.localStorage = { getItem: (name) => stored.get(name) ?? null, setItem: (name, value) => stored.set(name, value) };
commandHistory.enable(false);
await print(PROMPT); await type("id\r");
assert.deepEqual([texts(), commandHistory.enabled()], [[], false]);
commandHistory.enable(true);
stop();
for (let index = 0; index < 510; index += 1) { await print(PROMPT); await type(`echo ${index}\r`); }
assert.equal(texts().length, 500);
assert.equal(texts()[0], "echo 509");
commandHistory.remove("echo 509");
assert.equal(texts()[0], "echo 508");
