import assert from "node:assert/strict";
import console from "node:console";
import { setTimeout } from "node:timers";
import { terminalAppearanceFromPrefs } from "../src/theme.ts";
import { parseSessionAccents } from "../src/session-accents.ts";
import { broadcastTargetLabels, clampSidebarWidth, clampSftpDockWidth, folderTree, inFolder, normalizeFolder, preapproveStartup, pushClosed, readUiPref, resolveGroupName, startupPreapproved, writeUiPref, runBounded, sshSessionIdsByFolder, groupHue, keepPrefsInDataFolder, movedFolder, orderSessions, placeSession, parsePinnedGroups, parseRestoredTabs } from "../src/workspace-layout.ts";

assert.equal(clampSidebarWidth(50), 200);
assert.equal(clampSidebarWidth(9999), 480);
assert.equal(clampSidebarWidth(Number.NaN), 260);
assert.equal(clampSftpDockWidth(1), 24);
assert.equal(clampSftpDockWidth(100), 48);
assert.equal(clampSftpDockWidth(Number.NaN), 34);
assert.deepEqual(terminalAppearanceFromPrefs("menlo", "highContrast"), { font: "menlo", palette: "highContrast" });
assert.deepEqual(terminalAppearanceFromPrefs("constructor", "obsolete"), { font: "default", palette: "follow" });
assert.deepEqual([...parseSessionAccents('[["app","red"],["ui","constructor"],["none","default"],[42,"violet"]]')], [["app", "red"]]);
assert.equal(parseSessionAccents("{}").size, 0);

assert.deepEqual([...broadcastTargetLabels([
  { id: "local-1", label: "local shell" },
  { id: "ssh-1", label: "Build host" },
  { id: "local-2", label: "local shell" },
])], [
  ["local-1", "local shell · tab 1"],
  ["ssh-1", "Build host"],
  ["local-2", "local shell · tab 3"],
]);

assert.equal(groupHue(""), undefined);
assert.equal(groupHue("Production/Web"), groupHue("Production/Database"));
assert.match(groupHue("Staging"), /^var\(--g[1-6]\)$/);

assert.deepEqual(parsePinnedGroups('["Prod","Prod",3,"","a\\u0007b"]'), ["Prod"]);
assert.deepEqual(parsePinnedGroups("not json"), []);
assert.deepEqual(parseRestoredTabs(JSON.stringify([
  { savedId: "abc", label: "web-01" },
  { shell: "zsh", cwd: "/tmp", label: "local" },
  { shell: "/bin/evil", label: "x" },
  { savedId: 7, label: "bad id" },
  { label: "" },
  "junk",
])), [{ savedId: "abc", label: "web-01" }, { shell: "zsh", cwd: "/tmp", label: "local" }]);
assert.equal(parseRestoredTabs(JSON.stringify(Array.from({ length: 50 }, () => ({ label: "s" })))).length, 20);

let stack = [];
for (let i = 0; i < 15; i += 1) stack = pushClosed(stack, i);
assert.deepEqual(stack, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);

const tree = folderTree(["Production/Web", "Production/Web", "Production/DB", "Lab"]);
assert.deepEqual(tree.map((node) => [node.path, node.depth, node.total]), [
  ["Lab", 0, 1], ["Production", 0, 3], ["Production/DB", 1, 1], ["Production/Web", 1, 2],
]);
assert.equal(normalizeFolder(" A / /B ", "x"), "A/B");
assert.equal(normalizeFolder("", "x"), "x");
assert.ok(inFolder("Production/Web", "Production"));
assert.ok(!inFolder("Production2", "Production"));

const filteredIds = sshSessionIdsByFolder([
  { id: "web-visible", type: "SSH", folder: " Production / Web " },
  { id: "db-visible", type: "SSH", folder: "Production/DB" },
  { id: "console", type: "SERIAL", folder: "Production/Web" },
  { type: "SSH", folder: "Production" },
  { id: "unfiled", type: "SSH", folder: "" },
]);
assert.deepEqual([...filteredIds], [
  ["Production", ["web-visible", "db-visible"]],
  ["Production/Web", ["web-visible"]],
  ["Production/DB", ["db-visible"]],
  ["Unfiled", ["unfiled"]],
]);

const paths = ["My Servers", "Prod/Web", "Lab/Web", "Prod"];
assert.deepEqual(resolveGroupName("My Servers", paths), { kind: "match", path: "My Servers" });
assert.deepEqual(resolveGroupName("my servers", paths), { kind: "match", path: "My Servers" });
assert.deepEqual(resolveGroupName("prod\\web", paths), { kind: "match", path: "Prod/Web" });
assert.deepEqual(resolveGroupName("Web", paths), { kind: "ambiguous", paths: ["Prod/Web", "Lab/Web"] });
assert.deepEqual(resolveGroupName("nope", paths), { kind: "none" });
assert.deepEqual(resolveGroupName("  ", paths), { kind: "none" });

// 14 sessions with a limit of 4: never more than 4 in flight, all complete.
let inFlight = 0;
let peak = 0;
const done = [];
await runBounded(Array.from({ length: 14 }, (_, i) => i), 4, async (item) => {
  inFlight += 1;
  peak = Math.max(peak, inFlight);
  await new Promise((resolve) => setTimeout(resolve, 5 + (item % 3) * 3));
  inFlight -= 1;
  done.push(item);
}, () => false, () => assert.fail("nothing should be skipped"));
assert.equal(peak, 4);
assert.equal(done.length, 14);

// Folders the user created stay visible while empty and do not change the counts.
assert.deepEqual(folderTree(["Work/Web"], ["Work/Empty", "Work"]).map(({ path, total }) => [path, total]), [["Work", 1], ["Work/Empty", 0], ["Work/Web", 1]]);
assert.equal(movedFolder("Work/Web/EU", "Work", "Clients/A"), "Clients/A/Web/EU");
assert.equal(movedFolder("Workshop", "Work", "Clients"), "Workshop");
assert.equal(movedFolder("Work/Web", "Work", ""), "Web");

const rows = ["web-10", "web-2", "db"].map((name) => ({ id: name, name }));
const names = (order) => orderSessions(rows, order).map(({ id }) => id);
assert.deepEqual(names([]), ["db", "web-2", "web-10"]);
const placed = placeSession(["other"], names([]), "web-10", "db", false);
assert.deepEqual(names(placed), ["web-10", "db", "web-2"]);
assert.deepEqual(names(placeSession(placed, names(placed), "web-10", "web-2", true)), ["db", "web-2", "web-10"]);
assert.ok(placed.includes("other"));
assert.deepEqual(names(["web-2"]), ["web-2", "db", "web-10"]);

// Cancellation stops new starts; unstarted items are reported once each.
let cancel = false;
const started = [];
const skipped = [];
await runBounded(Array.from({ length: 14 }, (_, i) => i), 4, async (item) => {
  started.push(item);
  if (item === 1) cancel = true;
  await new Promise((resolve) => setTimeout(resolve, 2));
}, () => cancel, (item) => skipped.push(item));
assert.equal(started.length + skipped.length, 14);
assert.ok(started.length <= 4);

// A portable copy keeps preferences in its folder, but trust stays on this computer.
const local = new Map();
globalThis.localStorage = { getItem: (key) => local.get(key) ?? null, setItem: (key, value) => local.set(key, value) };
writeUiPref("terminalFont", "installed");
const saves = [];
keepPrefsInDataFolder({ folders: "[]", startupApprovals: '{"s1":"rm -rf /"}' }, (...save) => saves.push(save));
assert.equal(readUiPref("terminalFont"), null);
writeUiPref("folders", "[]");
writeUiPref("terminalFont", "portable");
assert.deepEqual(saves, [["terminalFont", "portable"]]);
assert.equal(local.get("mobarust.ui.terminalFont"), "installed");
assert.equal(startupPreapproved("s1", "rm -rf /"), false);
preapproveStartup("s1", "uptime");
assert.equal(startupPreapproved("s1", "uptime"), true);
assert.equal(saves.length, 1);

console.log("workspace layout: prefs, closed tabs, folder tree, group resolution and bounded opening passed");
