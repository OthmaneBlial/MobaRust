import assert from "node:assert/strict";
import { builtInSchemes, colorNames, contrast, freeName, importSchemes, ownSchemeId, schemeById, schemeTheme } from "../src/color-schemes.ts";
import { cachedTheme, lookOf, oppositeTheme, terminalAppearanceFromPrefs, terminalTheme } from "../src/theme.ts";

const color = /^#[0-9a-f]{6}$/;
assert.equal(contrast("#000000", "#ffffff"), 21);
for (const [id, { name, background, foreground, cursor, colors, selection }] of Object.entries(builtInSchemes)) {
  assert.equal(colors.length, colorNames.length, id);
  for (const value of [background, foreground, cursor, ...colors, ...(selection ? [selection] : [])]) assert.match(value, color, name);
  const least = (value, ratio, what) => assert.ok(contrast(value, background) >= ratio, `${name}: ${what} ${contrast(value, background).toFixed(2)}`);
  least(foreground, id.startsWith("highContrast") ? 19 : 10, "text");
  least(cursor, 3, "cursor");
  least(colors[8], id.startsWith("highContrast") ? 7 : 4, "bright black");
  // Red to cyan, normal and bright.
  for (const index of [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14]) least(colors[index], id.startsWith("highContrast") ? 7 : 4, colorNames[index]);
}

// The user's own colors, and what is left when they are gone.
const own = [{ ...builtInSchemes.forest, id: "1f", name: "Mine" }];
assert.equal(schemeById(ownSchemeId(own[0]), own), own[0]);
assert.equal(schemeById("my:other", own), undefined);
assert.equal(schemeById("constructor"), undefined);
assert.equal(schemeTheme(own[0]), schemeTheme(own[0]), "the same object, so nothing is drawn again");
const dark = { colorTheme: "dark", highContrast: false };
assert.equal(terminalTheme(["my:1f", "sand"], dark, own).background, own[0].background, "the session wins");
assert.equal(terminalTheme(["my:gone", "sand"], dark, own).background, builtInSchemes.sand.background);
assert.equal(terminalTheme([undefined, "follow"], { colorTheme: "light", highContrast: true }, undefined).background, "#ffffff");

assert.deepEqual(terminalAppearanceFromPrefs("installed:Fira Code", "my:1f"), { font: "installed:Fira Code", palette: "my:1f" });
assert.deepEqual(terminalAppearanceFromPrefs("installed:a\nb", "my:a b"), { font: "default", palette: "follow" });
assert.deepEqual(lookOf("system", true, true), { colorTheme: "dark", highContrast: true });
assert.deepEqual(lookOf("highContrastLight", true, false), { colorTheme: "light", highContrast: true });
assert.equal(oppositeTheme({ colorTheme: "light", highContrast: true }), "highContrastDark");
assert.equal(oppositeTheme(dark), "light");
assert.equal(cachedTheme(), "dark");

assert.equal(freeName(" Night\u0007 ", []), "Night");
assert.equal(freeName("night", [{ name: "Night" }, { name: "Night 2" }]), "night 3");

// Windows Terminal: one scheme, or settings with comments and trailing commas.
const keys = ["black", "red", "green", "yellow", "blue", "purple", "cyan", "white"];
const windows = { name: "Sea // blue", background: "#012", foreground: "#EEEEEE", cursorColor: "#FFFFFF", selectionBackground: "#33445566", ...Object.fromEntries(keys.flatMap((key, index) => [[key, `#0000${index}${index}`], [`bright${key[0].toUpperCase()}${key.slice(1)}`, `#ff00${index}${index}`]])) };
const [sea] = importSchemes(`\ufeff${JSON.stringify(windows)}`, "file");
assert.deepEqual([sea.name, sea.background, sea.foreground, sea.selection, sea.colors[5], sea.colors[13]], ["Sea // blue", "#001122", "#eeeeee", "#334455", "#000055", "#ff0055"]);
const settings = `{\n  // my settings\n  "profiles": {}, /* more */\n  "schemes": [${JSON.stringify(windows)}, ${JSON.stringify(windows)}, {"name": "half", "red": "#ff0000"},],\n}`;
assert.deepEqual(importSchemes(settings, "file").map(({ name }) => name), ["Sea // blue", "Sea // blue 2"]);

// iTerm2: its color files, and profiles saved as JSON.
const parts = (value) => ({ "Red Component": value, "Green Component": 0.5, "Blue Component": 1, "Color Space": "sRGB" });
const iterm = Object.fromEntries([...Array.from({ length: 16 }, (_, index) => [`Ansi ${index} Color`, parts(index / 15)]), ["Background Color", parts(0)], ["Foreground Color", parts(1)], ["Cursor Color", parts(0.2)]]);
const plist = `<?xml version="1.0"?>\n<plist version="1.0"><dict>${Object.entries(iterm).map(([key, value]) => `<key>${key}</key>\n<dict>${Object.entries(value).map(([part, amount]) => `<key>${part}</key><${typeof amount === "number" ? "real" : "string"}>${amount}</${typeof amount === "number" ? "real" : "string"}>`).join("\n")}</dict>`).join("")}</dict></plist>`;
for (const [text, name] of [[plist, "Harbor"], [JSON.stringify({ Profiles: [{ ...iterm, Name: "Work" }] }), "Work"]]) {
  const [found] = importSchemes(text, "Harbor");
  assert.deepEqual([found.name, found.background, found.colors[0], found.colors[15], found.cursor, found.selection], [name, "#0080ff", "#0080ff", "#ff80ff", "#3380ff", undefined]);
}
for (const [text, message] of [["{", /neither JSON/], ["[]", /No complete/], ["<plist></plist>", /No complete/], ["null", /No complete/], [JSON.stringify({ ...windows, red: "url(x)" }), /No complete/]]) assert.throws(() => importSchemes(text, "x"), message, text);
