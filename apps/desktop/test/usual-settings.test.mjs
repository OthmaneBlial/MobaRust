import assert from "node:assert/strict";
import { isChanged, withUsual } from "../src/usual-settings.ts";
import { matches } from "../src/settings-search.ts";
import { whereOf } from "../src/where.ts";

const defaults = { settings: { general: { theme: "dark" }, terminal: { scrollbackLines: 5000 }, files: { editor: null } }, look: { font: "default" } };
const draft = { settings: { general: { theme: "light", closeWithoutAsking: false }, terminal: { scrollbackLines: 5000, middleClickPaste: true }, files: { editor: "" } }, look: { font: "folder:X" } };
const changed = (path, usual) => isChanged(draft, defaults, path, usual);
assert.deepEqual([changed("general.theme"), changed("terminal.scrollbackLines"), changed("look.font"), changed("files.editor")], [true, false, true, false]);
assert.deepEqual([changed("general.closeWithoutAsking", false), changed("terminal.middleClickPaste", true), changed("terminal.middleClickPaste", false), changed("terminal.remoteCopy", false)], [false, false, true, false]);
const back = withUsual(draft, defaults, "general.theme");
assert.equal(back.settings.general.theme, "dark");
assert.equal(back.settings.terminal, draft.settings.terminal);
assert.equal("middleClickPaste" in withUsual(draft, defaults, "terminal.middleClickPaste").settings.terminal, false);
assert.equal(withUsual(draft, defaults, "look.font").look.font, "default");
assert.equal(draft.look.font, "folder:X");

assert.ok(matches("Dossier de téléchargement", "telech dossier"));
assert.ok(!matches("Theme", " ") && !matches("Theme", "font"));

const tab = { remoteProtocol: "ssh", label: "web", localTarget: { type: "default" }, reopen: { kind: "ssh", label: "web", request: { host: "2001:db8::5", port: 2222, username: "root", auth: { method: "agent" }, jumpHosts: [{ host: "gate", port: 22, username: "me" }, { host: "inner", port: 22, username: "me" }], ssh: { agent_forwarding: true, proxy: { kind: "socks5", host: "proxy", port: 1080, username: "secret-user", credential_ref: "secret-ref" } } } } };
const where = whereOf(tab, undefined, "/srv/shop");
assert.equal(where.who, "root@2001:db8::5");
assert.deepEqual(where.rows.map(({ value }) => value).slice(0, 6), ["root", "[2001:db8::5]:2222", "SSH", "me@gate:22 → me@inner:22", "SOCKS proxy:1080", "/srv/shop"]);
assert.ok(where.rows.some(({ label, unsafe }) => label === "SSH agent" && unsafe));
assert.ok(!JSON.stringify(where).includes("secret"));
assert.equal(whereOf({ remoteProtocol: "telnet", label: "sw", remoteHost: "switch", localTarget: { type: "default" } }, { hostname: "switch", port: 23, username: null }).rows[1].unsafe, true);
assert.equal(whereOf({ remoteProtocol: null, label: "zsh", localTarget: { type: "default", shell: "zsh" } }).who, "This computer");
globalThis.console.log("Settings go back one by one, search ignores accents, and a tab says who works where.");
