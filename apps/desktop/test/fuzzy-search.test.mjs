import assert from "node:assert/strict";
import { filterAndRankByFuzzy, filterAndRankByFuzzyFields, fuzzyScore, inListOrder, noteMatchPreview } from "../src/fuzzy-search.ts";

// Empty query keeps original order.
const sample = [
  { name: "alpha-web-01", detail: "deploy@10.0.0.1", folder: "JJ/Web", type: "SSH", tags: ["prod"] },
  { name: "K-25 (op) (lightwhale)", detail: "op@192.168.1.9", folder: "personal", type: "SSH", tags: ["imported"] },
  { name: "K-33 (op) (lightwhale)", detail: "op@192.168.1.11", folder: "personal", type: "SSH", tags: ["imported"] },
  { name: "rdp-win-box", detail: "admin@10.0.0.50", folder: "JJ/Windows", type: "RDP", tags: [] },
];
const haystack = (item) => `${item.name} ${item.detail} ${item.folder} ${item.type} ${item.tags.join(" ")}`;
const fieldsOf = (item) => [item.name, item.detail, item.folder, item.type, ...item.tags];

assert.deepEqual(filterAndRankByFuzzy(sample, "   ", haystack), sample);

// Whole-word mode: no letter-skipping and no mid-word hits.
assert.equal(fuzzyScore("ai", "jj-prod-ai-linux-03-ec2", { mode: "word" }) !== null, true);
assert.equal(fuzzyScore("ai", "audit", { mode: "word" }), null);
assert.equal(fuzzyScore("ai", "admin", { mode: "word" }), null);
assert.equal(fuzzyScore("ai", "main", { mode: "word" }), null);
assert.equal(fuzzyScore("ai", "email", { mode: "word" }), null);
assert.notEqual(fuzzyScore("prod", "[prod] JJTimesheets-3", { mode: "word" }), null);
assert.notEqual(fuzzyScore("new", "[NEW] JJSFTP", { mode: "word" }), null);
assert.notEqual(fuzzyScore("kotlyar", "localhost\\kotlyar", { mode: "word" }), null);
assert.equal(fuzzyScore("sheet", "jj-timesheets-01-ec2", { mode: "word" }), null);
assert.notEqual(fuzzyScore("'sheet", "jj-timesheets-01-ec2"), null);

// By default a term is found as soon as a part of it is typed, also in names and addresses.
assert.notEqual(fuzzyScore("sheet", "jj-timesheets-01-ec2"), null);
assert.notEqual(fuzzyScore("produ", "web-production"), null);
assert.notEqual(fuzzyScore("backup-s", "backup-server"), null);
assert.notEqual(fuzzyScore("10.0.0.1", "deploy@10.0.0.12"), null);
assert.equal(fuzzyScore("ai", "admin"), null);

// Substring mode broadens bare terms to contiguous substrings without letter-skipping.
assert.notEqual(fuzzyScore("sheet", "jj-timesheets-01-ec2", { mode: "substring" }), null);
assert.equal(fuzzyScore("ai", "audit", { mode: "substring" }), null);
assert.equal(fuzzyScore("ai", "admin", { mode: "substring" }), null);
assert.notEqual(fuzzyScore("ai", "main", { mode: "substring" }), null);

// Fuzzy mode enables bounded subsequence matching (`k33`, `lw`).
const k33 = filterAndRankByFuzzy(sample, "k33 lw", haystack, { mode: "fuzzy" });
assert.deepEqual(k33.map((x) => x.name), ["K-33 (op) (lightwhale)"]);
assert.deepEqual(filterAndRankByFuzzy(sample, "k33 lw", haystack), []);

// Negation excludes matching items (contained text by default, fuzzy in fuzzy mode).
const no25 = filterAndRankByFuzzy(sample, "lightwhale !25", haystack);
assert.deepEqual(no25.map((x) => x.name), ["K-33 (op) (lightwhale)"]);
const lwMatches = filterAndRankByFuzzy(sample, "lw !25", haystack, { mode: "fuzzy" });
assert.deepEqual(lwMatches.map((x) => x.name), ["K-33 (op) (lightwhale)"]);

// Exact substring operator (`'`).
assert.equal(fuzzyScore("'k33", "K-33 (op)"), null);
assert.notEqual(fuzzyScore("'k-33", "K-33 (op)"), null);

// Prefix (`^`) and suffix (`$`) operators work in every mode.
assert.notEqual(fuzzyScore("^192.168", "op@192.168.1.11"), null);
assert.notEqual(fuzzyScore("^168", "op@192.168.1.11"), null); // `.` is a word boundary.
assert.equal(fuzzyScore("^92", "op@192.168.1.11"), null); // mid-word does not match prefix.
assert.notEqual(fuzzyScore(".11$", "op@192.168.1.11 SSH"), null);
assert.equal(fuzzyScore(".19$", "op@192.168.1.11 SSH"), null);
assert.equal(fuzzyScore("19$", "op@192.168.1.11 SSH"), null);

// Smart case: lowercase is case-insensitive, uppercase enforces case (when matchCase is omitted).
assert.notEqual(fuzzyScore("ssh", "personal SSH"), null);
assert.equal(fuzzyScore("Ssh", "personal ssh"), null);
assert.notEqual(fuzzyScore("SSH", "personal SSH"), null);

// Explicit matchCase option overrides smart case across modes.
assert.notEqual(fuzzyScore("GARCI", "jj-garci-prod", { matchCase: false }), null);
assert.notEqual(fuzzyScore("GARCI", "jj-garci-prod", { mode: "substring", matchCase: false }), null);
assert.equal(fuzzyScore("GARCI", "jj-garci-prod", { matchCase: true }), null);
assert.equal(fuzzyScore("garci", "jj-GARCI-prod", { matchCase: true }), null);
assert.notEqual(fuzzyScore("GARCI", "jj-GARCI-prod", { matchCase: true }), null);

// Multi-select modes combine with OR; an empty array falls back to contained text.
assert.notEqual(fuzzyScore("sheet", "jj-timesheets-01-ec2", { modes: [] }), null);
assert.notEqual(fuzzyScore("ai", "jj-prod-ai-linux-03-ec2", { modes: [] }), null);
assert.notEqual(fuzzyScore("sheet", "jj-timesheets-01-ec2", { modes: ["word", "substring"] }), null);
const wordOverSub = filterAndRankByFuzzy(
  [{ text: "timesheets" }, { text: "jj-sheet-01" }],
  "sheet",
  (x) => x.text,
  { modes: ["word", "substring"] },
);
assert.equal(wordOverSub[0].text, "jj-sheet-01");
assert.deepEqual(filterAndRankByFuzzy(sample, "k33 lw", haystack, { modes: ["word", "fuzzy"] }).map((x) => x.name), ["K-33 (op) (lightwhale)"]);
assert.deepEqual(filterAndRankByFuzzy(sample, "k33 lw", haystack, { modes: ["substring", "fuzzy"] }).map((x) => x.name), ["K-33 (op) (lightwhale)"]);
// Negated term under multi-mode excludes if it matches any checked mode.
assert.deepEqual(filterAndRankByFuzzy(sample, "lightwhale !k33", haystack, { modes: ["word", "fuzzy"] }).map((x) => x.name), ["K-25 (op) (lightwhale)"]);
// matchCase combines with multi-select modes.
assert.equal(fuzzyScore("SHEET", "jj-timesheets-01-ec2", { modes: ["word", "substring"], matchCase: true }), null);
assert.notEqual(fuzzyScore("SHEET", "jj-timesheets-01-ec2", { modes: ["word", "substring"], matchCase: false }), null);

// Ranking in fuzzy mode: exact / word-boundary matches rank above loose subsequence matches.
const ranked = filterAndRankByFuzzy(
  [
    { text: "a___b___c_k_3_3_other" },
    { text: "personal/k-33" },
    { text: "k33" },
  ],
  "k33",
  (x) => x.text,
  { mode: "fuzzy" },
);
assert.equal(ranked[0].text, "k33");
assert.equal(ranked[1].text, "personal/k-33");

// Folder matching works alongside name/detail.
const personal = filterAndRankByFuzzy(sample, "personal 11", haystack);
assert.equal(personal[0].name, "K-33 (op) (lightwhale)");
const personalExact = filterAndRankByFuzzy(sample, "personal '11", haystack);
assert.deepEqual(personalExact.map((x) => x.name), ["K-33 (op) (lightwhale)"]);

// Standalone `!` or `'` tokens do not crash or filter everything out.
assert.equal(filterAndRankByFuzzy(sample, "! ' ^", haystack).length, sample.length);

// Regression: "prod a4" must only match whole-word "a4" in default mode,
// and never stitch username@ip or distant words in fuzzy mode.
const prodServers = [
  { name: "jj-prod-ai-linux-03-ec2 (kotlyar)", detail: "kotlyar@100.49.86.1", folder: "Servers", type: "SSH", tags: [] },
  { name: "jj-aws-jandj-com-prod-v4 (kotlyar)", detail: "kotlyar@10.0.0.1", folder: "Servers", type: "SSH", tags: ["jandj.com", "prod"] },
  { name: "jj-prod-generic-ec2 (Administrator)", detail: "Administrator@54.224.244.10", folder: "Servers", type: "RDP", tags: [] },
  { name: "jj-prod-gard-ec2 (localhost\\kotlyar)", detail: "kotlyar@44.221.161.218:3389", folder: "Servers", type: "RDP", tags: [] },
  { name: "jj-prod-a4-edge", detail: "deploy@10.0.0.9", folder: "Servers", type: "SSH", tags: [] },
  { name: "jj-prod-a-4-edge", detail: "deploy@10.0.0.10", folder: "Servers", type: "SSH", tags: [] },
  { name: "jj-prod-alpha a-4", detail: "deploy@10.0.0.11", folder: "Servers", type: "SSH", tags: [] },
];
const splitDetail = (detail) => {
  const parts = [];
  for (const chunk of detail.split(/\s+·\s+|@|\s+/)) {
    if (!chunk) continue;
    const portMatch = /^(.*):(\d+)$/.exec(chunk);
    if (portMatch) {
      if (portMatch[1]) parts.push(portMatch[1]);
      parts.push(portMatch[2]);
    } else {
      parts.push(chunk);
    }
  }
  return parts;
};
const prodFields = (item) => ({
  exact: fieldsOf(item),
  fuzzy: [item.name, ...splitDetail(item.detail), item.folder, item.type, ...item.tags],
});

assert.deepEqual(
  filterAndRankByFuzzyFields(prodServers, "prod a4", prodFields).map((x) => x.name),
  ["jj-prod-a4-edge"],
);
assert.deepEqual(
  filterAndRankByFuzzyFields(prodServers, "prod a4", prodFields, { mode: "fuzzy" }).map((x) => x.name),
  ["jj-prod-a4-edge", "jj-prod-a-4-edge", "jj-prod-alpha a-4"],
);

// Exact contiguous user@ip and prefix/suffix still work against unsplit `detail`.
assert.deepEqual(
  filterAndRankByFuzzyFields(prodServers, "kotlyar@44", prodFields).map((x) => x.name),
  ["jj-prod-gard-ec2 (localhost\\kotlyar)"],
);
assert.deepEqual(
  filterAndRankByFuzzyFields(prodServers, "^kotlyar@44", prodFields).map((x) => x.name),
  ["jj-prod-gard-ec2 (localhost\\kotlyar)"],
);
assert.deepEqual(
  filterAndRankByFuzzyFields(prodServers, "3389$", prodFields).map((x) => x.name),
  ["jj-prod-gard-ec2 (localhost\\kotlyar)"],
);

// Cross-field AND queries continue to work.
assert.deepEqual(
  filterAndRankByFuzzyFields(prodServers, "prod 100.49", prodFields).map((x) => x.name),
  ["jj-prod-ai-linux-03-ec2 (kotlyar)"],
);

// Negation no longer over-excludes distant subsequence matches in any mode.
assert.notEqual(fuzzyScore("!25", "op@192.168.1.5"), null);
assert.notEqual(fuzzyScore("!25", "op@192.168.1.5", { mode: "fuzzy" }), null);
assert.equal(fuzzyScore("!25", "K-25 (op)"), null);

// IPv6 `:port` preserves the address when splitting detail.
assert.deepEqual(splitDetail("op@[::1]:22"), ["op", "[::1]", "22"]);

// The other modes show what was found in the order of the list.
const listed = ["web-staging", "db", "web"];
const found = filterAndRankByFuzzy(listed, "web", (item) => item);
assert.deepEqual(found, ["web", "web-staging"]);
assert.deepEqual(inListOrder(listed, found), ["web-staging", "web"]);

// Secondary prose fields (session notes): omitted by default, no fuzzy subsequence noise,
// down-weighted relative to primary fields, and compatible with multi-select / operators.
const noted = [
  { name: "app-07", detail: "deploy@10.0.2.7", notes: "Runs nginx reverse proxy\nTicket JIRA-412; keep 3 backups available" },
  { name: "nginx-edge", detail: "admin@10.0.2.8", notes: "Primary edge node" },
  { name: "db-01", detail: "pg@10.0.2.9", notes: "Do not reboot during backup window" },
];
const withoutNotes = (item) => ({ exact: [item.name, item.detail], fuzzy: [item.name, item.detail] });
const withNotes = (item) => ({ exact: [item.name, item.detail], fuzzy: [item.name, item.detail], secondary: [item.notes] });

assert.deepEqual(filterAndRankByFuzzyFields(noted, "jira-412", withoutNotes), []);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "!backup", withoutNotes).map((x) => x.name), ["app-07", "nginx-edge", "db-01"]);

// Primary matches always outrank secondary note matches, even when the note starts with the query.
const noteFirst = [
  { name: "worker-01", detail: "ops@10.0.0.2", notes: "alpha primary worker" },
  { name: "alpha-web", detail: "ops@10.0.0.3", notes: "" },
];
assert.deepEqual(
  filterAndRankByFuzzyFields(noteFirst, "alpha", withNotes, { mode: "fuzzy" }).map((x) => x.name),
  ["alpha-web", "worker-01"],
);

// Fuzzy mode does not generate loose subsequence hits inside prose notes.
assert.deepEqual(filterAndRankByFuzzyFields(noted, "k3", withNotes, { mode: "fuzzy" }), []);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "j412", withNotes, { mode: "fuzzy" }), []);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "ngx", withNotes, { mode: "fuzzy" }).map((x) => x.name), ["nginx-edge"]);

// Contiguous substring, whole-word, multi-select, matchCase, and negation all work on secondary notes.
assert.deepEqual(filterAndRankByFuzzyFields(noted, "jira-412", withNotes).map((x) => x.name), ["app-07"]);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "jira", withNotes, { mode: "word" }).map((x) => x.name), ["app-07"]);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "back", withNotes, { mode: "word" }), []);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "jira", withNotes, { modes: ["word", "fuzzy"] }).map((x) => x.name), ["app-07"]);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "JIRA-412", withNotes, { matchCase: true }).map((x) => x.name), ["app-07"]);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "jira-412", withNotes, { matchCase: true }), []);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "backup !reboot", withNotes).map((x) => x.name), ["app-07"]);

// Cross-field AND across primary name/detail and secondary note.
assert.deepEqual(filterAndRankByFuzzyFields(noted, "app-07 nginx", withNotes).map((x) => x.name), ["app-07"]);

// Prefix/suffix/exact operators apply to notes too.
assert.deepEqual(filterAndRankByFuzzyFields(noted, "^JIRA", withNotes).map((x) => x.name), ["app-07"]);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "window$", withNotes).map((x) => x.name), ["db-01"]);
assert.deepEqual(filterAndRankByFuzzyFields(noted, "'reverse proxy", withNotes).map((x) => x.name), ["app-07"]);

// Note preview helper collapses whitespace, truncates long notes, respects matchCase, and skips negations.
assert.equal(noteMatchPreview("Line 1\n  JIRA-412  ticket", "jira-412"), "Line 1 JIRA-412 ticket");
assert.equal(noteMatchPreview("Line 1\n  JIRA-412  ticket", "jira-412", { matchCase: true }), null);
assert.equal(noteMatchPreview("Line 1\n  JIRA-412  ticket", "!jira"), null);
assert.equal(noteMatchPreview("   \n  ", "jira"), null);
const longNote = "Prefix context padding words before the real sentence. Maintenance target JIRA-9991 lives inside this runbook section with plenty of trailing words afterward.";
const preview = noteMatchPreview(longNote, "JIRA-9991");
assert.ok(preview && preview.includes("JIRA-9991") && preview.startsWith("…") && preview.endsWith("…"));
assert.ok(preview.length <= 80);
