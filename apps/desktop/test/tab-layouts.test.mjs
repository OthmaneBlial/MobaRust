import assert from "node:assert/strict";
import { gridOf, joinTab, leaveSplit, neighborsOf, removeTab, replaceTab, showTab, singleTab } from "../src/tab-layouts.ts";
import { layoutTerminalIds, paneBounds } from "../src/terminal-layout.ts";
import { environmentOf, iconOf, movedMarks, tinted } from "../src/marks.ts";
import { pinTab, placeTab } from "../src/tab-options.ts";
import { captureWorkspace, openWorkspace, parseLastTabs } from "../src/workspaces.ts";

const ids = (node) => layoutTerminalIds(node).join(" ");
const text = ({ shown, parked }) => [ids(shown), ...parked.map(ids)].join(" | ");

// A split survives looking at another tab and comes back with any of its tabs.
let layouts = joinTab(singleTab("a"), "b", "a", "right");
assert.equal(text(layouts), "a b");
layouts = showTab(layouts, "c");
assert.equal(text(layouts), "c | a b");
layouts = joinTab(layouts, "d", "c", "down", true);
assert.equal(text(layouts), "d c | a b");
assert.equal(text(showTab(layouts, "b")), "a b | d c");
assert.deepEqual(neighborsOf(layouts, "a"), ["b"]);
// Joining takes the tab out of its old split; one pane alone is no split.
assert.equal(text(joinTab(layouts, "b", "c", "right")), "d c b");
assert.equal(joinTab(layouts, "c", "c", "right"), layouts);
assert.equal(text(leaveSplit(layouts, "c")), "c | a b");
assert.equal(text(leaveSplit(joinTab(layouts, "e", "c", "right"), "e")), "e | a b | d c");
// Closing: a neighbor stays, the last one shows the given tab with its split.
assert.equal(text(removeTab(layouts, "d", "a")), "c | a b");
assert.equal(text(removeTab(singleTab("x"), "x", "y")), "y");
assert.equal(text(removeTab(showTab(layouts, "x"), "x", "a")), "a b | d c");
assert.equal(text(replaceTab(layouts, "a", "z")), "d c | z b");

// Nine panes have the same size and the order of the list.
for (const [count, columns, rows] of [[1, 1, 1], [3, 3, 1], [4, 2, 2], [6, 3, 2], [9, 3, 3]]) {
  const names = Array.from({ length: count }, (_, index) => `t${index}`);
  const node = gridOf(names);
  assert.deepEqual(layoutTerminalIds(node), names);
  for (const { width, height } of paneBounds(node).values()) {
    assert.ok(Math.abs(width - 100 / columns) < 0.01 && Math.abs(height - 100 / rows) < 0.01, `${count}`);
  }
}

// A workspace keeps saved sessions, shells, sizes and names, and never a connection that is not saved.
const tab = (id, extra) => ({ id, label: id, remoteProtocol: null, localTarget: { type: "default" }, status: "connected", ...extra });
const sessions = [{ id: "s1", name: "web", protocol: "SSH", hostname: "web.example" }, { id: "s2", name: "desk", protocol: "RDP", hostname: "desk.example" }];
const open = [
  tab("one", { remoteProtocol: "ssh", savedId: "s1", pinned: true }),
  tab("two", { remoteProtocol: "ssh", reopen: { kind: "ssh", request: { host: "secret.example" } } }),
  tab("three", { localTarget: { type: "default", shell: "zsh" }, label: "logs", pinnedLabel: true }),
  tab("four", { remoteProtocol: "rdp", profileId: "s2" }),
  tab("five", { localTarget: { type: "default", startupCommand: "rm x" } }),
];
let shown = joinTab(joinTab(singleTab("one"), "two", "one", "right"), "three", "two", "down");
const { workspace, leftOut } = captureWorkspace("Lab", true, open, shown, "three", new Set(["s1", "s2"]), (id) => id === "three" ? "/srv/a" : undefined);
assert.deepEqual(leftOut, ["two", "five"]);
assert.ok(!JSON.stringify(workspace).includes("secret"));
assert.deepEqual(workspace.splits, [{ direction: "right", ratio: 50, first: 0, second: 1 }]);
assert.equal(workspace.active, 1);
const again = openWorkspace(JSON.parse(JSON.stringify(workspace)), sessions.slice(0, 1));
assert.deepEqual(again.missing, ["four"]);
assert.deepEqual(again.tabs.map(({ label, cold, status, savedId, pinned }) => [label, cold, status, savedId, pinned]), [["web", true, "closed", "s1", true], ["logs", true, "closed", undefined, undefined]]);
assert.deepEqual(again.tabs[1].localTarget, { type: "default", shell: "zsh", cwd: "/srv/a" });
assert.equal(again.active, again.tabs[1].id);
assert.deepEqual(layoutTerminalIds(again.splits[0]), again.tabs.map(({ id }) => id));

// Tabs of the last run: the simple list of older versions still works, and broken text opens nothing.
assert.deepEqual(parseLastTabs(null, JSON.stringify([{ savedId: "s1", label: "web" }, { shell: "zsh", label: "z" }])).tabs, [{ label: "web", session: "s1" }, { label: "z", shell: "zsh", folder: undefined }]);
assert.equal(parseLastTabs("{", null), null);
assert.equal(parseLastTabs("[]", null), null);

// Pinned tabs stay together at the left.
const row = (text) => text.split(" ").map((name) => ({ id: name.replace("!", ""), pinned: name.endsWith("!") || undefined }));
const names = (tabs) => tabs.map(({ id, pinned }) => id + (pinned ? "!" : "")).join(" ");
assert.equal(names(pinTab(row("a! b c d"), "c", true)), "a! c! b d");
assert.equal(names(pinTab(row("a! b! c"), "a", false)), "b! a c");
assert.equal(names(placeTab(row("a! b c d"), "d", "b", false)), "a! d b c");
assert.equal(names(placeTab(row("a! b c d"), "d", "a", true)), "a! b c d");

// A session has the marks of the closest folder, unless it has its own. No label means none.
const marks = { Prod: { environment: { label: "Production", color: "red", guarded: true }, icon: "router" }, "Prod/db": { icon: "database" }, Lab: { environment: { label: "Lab", color: "green" } } };
const inside = (folder, options, protocol = "SSH") => ({ folder, options, protocol });
assert.equal(environmentOf(inside("Prod/db/eu"), marks).label, "Production");
assert.equal(iconOf(inside("Prod/db/eu"), marks), "database");
assert.equal(environmentOf(inside("Prod", { environment: { label: "", color: "red" } }), marks), undefined);
assert.equal(environmentOf(inside("Production"), marks), undefined);
assert.equal(environmentOf(inside("Prod", {}, "LOCAL"), marks), undefined);
// Renaming a folder keeps its marks, and never those of the place it goes to.
assert.deepEqual(Object.keys(movedMarks(marks, "Prod", (path) => path.replace("Prod", "Live"))).sort(), ["Lab", "Live", "Live/db"]);
assert.equal(movedMarks(marks, "Prod", (path) => path.replace("Prod", "Lab")).Lab.environment.label, "Lab");
assert.deepEqual(Object.keys(movedMarks(marks, "Prod", () => "")), ["Lab"]);
assert.equal(tinted("#000000", { label: "x", color: "red", tint: true }), "#1b0806");
assert.equal(tinted("#000000", { label: "x", color: "red" }), "#000000");
