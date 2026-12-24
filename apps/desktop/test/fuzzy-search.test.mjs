import assert from "node:assert/strict";
import { filterAndRankByFuzzy, fuzzyScore } from "../src/fuzzy-search.ts";

// Empty query keeps original order.
const sample = [
  { name: "alpha-web-01", detail: "deploy@10.0.0.1", folder: "JJ/Web", type: "SSH", tags: ["prod"] },
  { name: "K-25 (op) (lightwhale)", detail: "op@192.168.1.9", folder: "personal", type: "SSH", tags: ["imported"] },
  { name: "K-33 (op) (lightwhale)", detail: "op@192.168.1.11", folder: "personal", type: "SSH", tags: ["imported"] },
  { name: "rdp-win-box", detail: "admin@10.0.0.50", folder: "JJ/Windows", type: "RDP", tags: [] },
];
const haystack = (item) => `${item.name} ${item.detail} ${item.folder} ${item.type} ${item.tags.join(" ")}`;

assert.deepEqual(filterAndRankByFuzzy(sample, "   ", haystack), sample);

// Fuzzy subsequence across characters and multi-term AND matching.
const k33 = filterAndRankByFuzzy(sample, "k33 lw", haystack);
assert.deepEqual(k33.map((x) => x.name), ["K-33 (op) (lightwhale)"]);

// Negation excludes matching items (and exact/fuzzy subsequence matching works like fzf).
const no25 = filterAndRankByFuzzy(sample, "light !25", haystack);
assert.deepEqual(no25.map((x) => x.name), ["K-33 (op) (lightwhale)"]);
const lwMatches = filterAndRankByFuzzy(sample, "lw !25", haystack);
assert.equal(lwMatches[0].name, "K-33 (op) (lightwhale)"); // "l" in alpha + "w" in web also matches, ranked below.

// Exact substring operator (`'`).
assert.equal(fuzzyScore("'k33", "K-33 (op)"), null);
assert.notEqual(fuzzyScore("'k-33", "K-33 (op)"), null);

// Prefix (`^`) and suffix (`$`) operators.
assert.notEqual(fuzzyScore("^192.168", "op@192.168.1.11"), null);
assert.notEqual(fuzzyScore("^168", "op@192.168.1.11"), null); // `.` is a word boundary.
assert.equal(fuzzyScore("^92", "op@192.168.1.11"), null); // mid-word does not match prefix.
assert.notEqual(fuzzyScore(".11$", "op@192.168.1.11 SSH"), null);
assert.equal(fuzzyScore(".19$", "op@192.168.1.11 SSH"), null);
assert.equal(fuzzyScore("19$", "op@192.168.1.11 SSH"), null);

// Smart case: lowercase is case-insensitive, uppercase enforces case.
assert.notEqual(fuzzyScore("ssh", "personal SSH"), null);
assert.equal(fuzzyScore("Ssh", "personal ssh"), null);
assert.notEqual(fuzzyScore("SSH", "personal SSH"), null);

// Ranking: exact / word-boundary matches rank above loose subsequence matches.
const ranked = filterAndRankByFuzzy(
  [
    { text: "a___b___c_k_3_3_other" },
    { text: "personal/k-33" },
    { text: "k33" },
  ],
  "k33",
  (x) => x.text,
);
assert.equal(ranked[0].text, "k33");
assert.equal(ranked[1].text, "personal/k-33");

// Folder matching works alongside name/detail (and exact `'11` filters out `1...1`).
const personal = filterAndRankByFuzzy(sample, "personal 11", haystack);
assert.equal(personal[0].name, "K-33 (op) (lightwhale)");
const personalExact = filterAndRankByFuzzy(sample, "personal '11", haystack);
assert.deepEqual(personalExact.map((x) => x.name), ["K-33 (op) (lightwhale)"]);

// Standalone `!` or `'` tokens do not crash or filter everything out.
assert.equal(filterAndRankByFuzzy(sample, "! ' ^", haystack).length, sample.length);
