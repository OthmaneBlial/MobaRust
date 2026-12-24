// Every text of the interface goes through `t` or `tn`, and every language has all of them.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import ts from "typescript";
import { setTexts, t, tn } from "../src/i18n.ts";

const src = new globalThis.URL("../src/", import.meta.url);
const files = readdirSync(src).filter((name) => /\.tsx?$/.test(name));
const texts = new Map();
const problems = [];
const readAtOnce = new Set();

// Examples and names that are the same in every language.
const SAME = /^[·\s]*(?:MobaRust|MobaXterm|PuTTY|SecureCRT|Bitwarden|KeePassXC|CSV|TSV|JSON|SSH|UTF-8|LF|UTC|TTL|SHA-256|MD5|CPU|ESC|Esc|Enter|Escape|Tab|Backspace|px)$/;

for (const name of files) {
  const tree = ts.createSourceFile(name, readFileSync(new globalThis.URL(name, src), "utf8"), ts.ScriptTarget.Latest, true, name.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const place = (node) => `${name}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const visit = (node, later = false) => {
    if (ts.isFunctionLike(node)) later = true;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (node.expression.text === "t" || node.expression.text === "tn")) {
      const many = node.expression.text === "tn";
      if (!later) readAtOnce.add(name);
      const [one, other] = many ? node.arguments.slice(1, 3) : [undefined, node.arguments[0]];
      if (!other || !ts.isStringLiteral(other) || (many && !ts.isStringLiteral(one))) problems.push(`${place(node)}: the text must be written out`);
      else {
        const known = texts.get(other.text);
        if (known && known.many !== many) problems.push(`${place(node)}: “${other.text}” is used with and without a number`);
        texts.set(other.text, { many, place: place(node) });
      }
    }
    if (ts.isJsxText(node) && name !== "AppearanceSettings.tsx") {
      const text = node.text.trim();
      if (/[A-Za-z]{2}/.test(text) && !SAME.test(text)) problems.push(`${place(node)}: “${text}” is not translated`);
    }
    if (ts.isJsxAttribute(node) && ["aria-label", "title", "alt"].includes(node.name.getText()) && node.initializer && ts.isStringLiteral(node.initializer) && /[A-Za-z]{2}/.test(node.initializer.text) && !SAME.test(node.initializer.text)) problems.push(`${place(node)}: “${node.initializer.text}” is not translated`);
    ts.forEachChild(node, (child) => visit(child, later));
  };
  visit(tree);
}

// These files are loaded before the language, so a text outside a function would stay English.
const early = new Set();
const follow = (name) => {
  if (early.has(name)) return;
  early.add(name);
  const source = readFileSync(new globalThis.URL(name, src), "utf8");
  if (readAtOnce.has(name)) problems.push(`${name}: is loaded before the language`);
  for (const [, found] of source.matchAll(/^import (?!type)[^;]*from "\.\/([\w-]+)(?:\.tsx?)?";/gm)) follow(files.find((file) => file.replace(/\.tsx?$/, "") === found));
};
follow("main.tsx");
assert.ok(early.size > 3);
assert.deepEqual(problems, []);
if (globalThis.process.argv[2]) writeFileSync(globalThis.process.argv[2], JSON.stringify(Object.fromEntries(texts), null, 1));

const parts = (text) => [...text.matchAll(/\{(\w+)\}/g)].map(([, name]) => name).sort().join(" ");
const languages = [...readFileSync(new globalThis.URL("languages.ts", src), "utf8").match(/LANGUAGES = \{([^}]*)\}/)[1].matchAll(/^\s*"?([\w-]+)"?:/gm)].map(([, id]) => id);
assert.ok(languages.length >= 9);
for (const language of languages.filter((id) => id !== "en")) {
  const table = JSON.parse(readFileSync(new globalThis.URL(`locales/${language}.json`, src), "utf8"));
  const forms = new Intl.PluralRules(language).resolvedOptions().pluralCategories;
  const wrong = [];
  for (const [text, { many, place }] of texts) {
    const found = Object.hasOwn(table, text) ? table[text] : undefined;
    if (found === undefined) wrong.push(`missing: ${text} (${place})`);
    else if (many) {
      if (typeof found !== "object" || forms.some((form) => !found[form])) wrong.push(`needs the forms ${forms.join(", ")}: ${text}`);
      else for (const form of Object.values(found)) if (parts(form).replace(/\bn\b ?/, "").trim() !== parts(text).replace(/\bn\b ?/, "").trim()) wrong.push(`other values in braces: ${text}`);
    } else if (typeof found !== "string" || !found.trim() || parts(found) !== parts(text)) wrong.push(`empty, or other values in braces: ${text}`);
  }
  for (const text of Object.keys(table)) if (!texts.has(text)) wrong.push(`not used any more: ${text}`);
  assert.deepEqual(wrong, [], `locales/${language}.json`);
}

setTexts("ru", { "Hello {name}": "Привет, {name}", "{n} files": { one: "{n} файл", few: "{n} файла", many: "{n} файлов", other: "{n} файла" } });
assert.deepEqual([t("Hello {name}", { name: "{n}" }), t("toString"), t("Not known {x}", { x: 0 })], ["Привет, {n}", "toString", "Not known 0"]);
assert.deepEqual([1, 3, 5, 21].map((n) => tn(n, "{n} file", "{n} files")), ["1 файл", "3 файла", "5 файлов", "21 файл"]);
setTexts("en", {});
assert.deepEqual([tn(1, "{n} file", "{n} files"), tn(2, "{n} file", "{n} files")], ["1 file", "2 files"]);
globalThis.console.log(`${texts.size} texts are complete in ${languages.length} languages.`);
