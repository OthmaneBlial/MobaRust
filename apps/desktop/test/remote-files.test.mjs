import assert from "node:assert/strict";
import { keepShown, NO_SELECTION, pick, pickAll, rowForKey } from "../src/file-selection.ts";
import { describeEntries, describeOutcome, shownEntries } from "../src/remote-files.ts";

const order = ["a", "b", "c", "d", "e"];
const paths = (selection) => [...selection.paths].sort().join("");

// Clicks: alone, Cmd/Ctrl adds or removes one, Shift takes everything between.
let selection = pick(order, NO_SELECTION, "b");
assert.equal(paths(selection), "b");
selection = pick(order, selection, "d", { toggle: true });
assert.equal(paths(selection), "bd");
selection = pick(order, selection, "b", { toggle: true });
assert.equal(paths(selection), "d");
selection = pick(order, pick(order, NO_SELECTION, "d"), "b", { extend: true });
assert.equal(paths(selection), "bcd");
// The range turns around its first row, also from the keyboard.
selection = pick(order, selection, "e", { extend: true });
assert.equal(paths(selection), "de");
assert.equal(paths(pick(order, pick(order, pick(order, NO_SELECTION, "a"), "c", { toggle: true }), "d", { toggle: true, extend: true })), "acd");
assert.equal(paths(pickAll(order, NO_SELECTION)), "abcde");

// Rows that a refresh or a filter took away are not acted on.
const kept = keepShown(["a", "c"], pick(order, pick(order, NO_SELECTION, "b"), "c", { extend: true }));
assert.equal(paths(kept), "c");
assert.equal(kept.anchor, null);
assert.equal(keepShown(order, selection), selection);
assert.equal(paths(pick(["a", "c"], kept, "a", { extend: true })), "ac");

assert.equal(rowForKey(order, null, "ArrowDown", 10), "a");
assert.equal(rowForKey(order, "b", "ArrowDown", 10), "c");
assert.equal(rowForKey(order, "a", "ArrowUp", 10), "a");
assert.equal(rowForKey(order, "b", "PageDown", 10), "e");
assert.equal(rowForKey(order, "b", "End", 10), "e");
assert.equal(rowForKey(order, "b", "x", 10), null);
assert.equal(rowForKey([], null, "ArrowDown", 10), null);

const entry = (name, change = {}) => ({ name, path: name, size: 1, isDirectory: false, isRegular: true, isSymlink: false, ...change });
const list = [entry("b10"), entry(".hidden"), entry("b9"), entry("Apps", { isDirectory: true, isRegular: false })];
assert.deepEqual(shownEntries(list, "name", false).map(({ name }) => name), ["Apps", "b9", "b10"]);
assert.equal(shownEntries(list, "name", true).length, 4);
assert.equal(describeEntries([list[0]]), "1 file");
assert.equal(describeEntries(list), "3 files and 1 folder");
assert.equal(describeEntries([...list, entry("l", { isSymlink: true, isRegular: false })]), "3 files, 1 folder and 1 link");

// A comparison of sizes is never reported as more.
const outcome = { files: 1, skipped: 0, verified: 1, plain: 0 };
assert.equal(describeOutcome(outcome), "checked with SHA-256");
assert.equal(describeOutcome({ ...outcome, verified: 0 }), "size checked only");
assert.equal(describeOutcome({ files: 3, skipped: 2, verified: 1, plain: 1, protocol: "scp" }), "3 files · 1 checked with SHA-256, the others by size only · 2 skipped · date or permissions not kept for 1 · the server refused SFTP, so SCP was used");
assert.equal(describeOutcome({ files: 0, skipped: 1, verified: 0, plain: 0 }), "1 skipped");
assert.equal(describeOutcome(undefined), "");

const { parseFolderReport, sameHost } = await import("../src/terminal-folder.ts");
assert.deepEqual(parseFolderReport("file://web-1/srv/a%20folder/%C3%A9"), { host: "web-1", folder: "/srv/a folder/é" });
assert.deepEqual(parseFolderReport("file:///etc"), { host: "", folder: "/etc" });
for (const bad of ["http://web-1/etc", "file://web-1", "/etc", "file://web-1/%00", "file://web-1/a%0Ab", "file://web-1/%zz"]) assert.equal(parseFolderReport(bad), null, bad);
// A second ssh to another host reports that host, and the file list must not go there.
assert.equal(sameHost("web-1", "WEB-1.example.com"), true);
assert.equal(sameHost("web.one.example", "web.two.example"), false);
assert.equal(sameHost("web-2", "web-1"), false);
assert.equal(sameHost("", ""), false);
