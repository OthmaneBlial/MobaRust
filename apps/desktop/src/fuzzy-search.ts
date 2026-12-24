/**
 * fzf-style extended fuzzy matcher for session search.
 *
 * Supported query syntax (space-separated AND terms):
 * - `foo`      fuzzy subsequence match (ranked by boundary/consecutive/exact bonuses)
 * - `'foo`     exact substring match
 * - `^foo`     prefix match (start of text or start of a field/word)
 * - `foo$`     suffix match (end of text or end of a field/word)
 * - `!foo`     negated term (excludes matching items; combines with `'`, `^`, `$`)
 *
 * Smart case: case-insensitive unless a term contains an uppercase letter.
 */

const WORD_BOUNDARIES = new Set([" ", "\t", "-", "_", "/", ".", "@", ":", "(", ")"]);

function isBoundary(text: string, index: number): boolean {
  return index === 0 || WORD_BOUNDARIES.has(text[index - 1] ?? "");
}

function isEndBoundary(text: string, index: number): boolean {
  return index === text.length || WORD_BOUNDARIES.has(text[index] ?? "");
}

function isSmartCaseSensitive(pattern: string): boolean {
  return /[A-Z]/.test(pattern);
}

function scoreSubsequence(text: string, pattern: string): number | null {
  if (!pattern) return 0;

  // Prefer contiguous exact substring matches when available.
  const exactIndex = text.indexOf(pattern);
  if (exactIndex !== -1) {
    let bonus = 30 + pattern.length * 4;
    if (isBoundary(text, exactIndex)) bonus += 16;
    if (exactIndex === 0) bonus += 8;
    return bonus - exactIndex * 0.05 - text.length * 0.01;
  }

  let score = 0;
  let ti = 0;
  let lastMatch = -2;
  let firstMatch = -1;

  for (let pi = 0; pi < pattern.length; pi += 1) {
    const ch = pattern[pi];
    const found = text.indexOf(ch, ti);
    if (found === -1) return null;

    if (firstMatch === -1) firstMatch = found;
    score += 4;

    if (found === lastMatch + 1) {
      score += 15;
    } else if (lastMatch >= 0) {
      score -= Math.min(8, found - lastMatch - 1);
    }

    if (isBoundary(text, found)) {
      score += pi === 0 ? 14 : 8;
    } else if (found > 0 && text[found] !== text[found].toLowerCase() && text[found - 1] === text[found - 1].toLowerCase()) {
      score += 8;
    }

    lastMatch = found;
    ti = found + 1;
  }

  if (firstMatch === 0) score += 8;
  return score - text.length * 0.01;
}

function scorePrefix(text: string, pattern: string): number | null {
  if (!pattern) return 0;
  let start = 0;
  while (start <= text.length - pattern.length) {
    const idx = text.indexOf(pattern, start);
    if (idx === -1) return null;
    if (isBoundary(text, idx)) {
      return (idx === 0 ? 48 : 36) + pattern.length * 4 - idx * 0.05 - text.length * 0.01;
    }
    start = idx + 1;
  }
  return null;
}

function scoreSuffix(text: string, pattern: string): number | null {
  if (!pattern) return 0;
  let start = 0;
  while (start <= text.length - pattern.length) {
    const idx = text.indexOf(pattern, start);
    if (idx === -1) return null;
    const end = idx + pattern.length;
    if (isEndBoundary(text, end)) {
      return (end === text.length ? 48 : 36) + pattern.length * 4 - idx * 0.05 - text.length * 0.01;
    }
    start = idx + 1;
  }
  return null;
}

function scoreExact(text: string, pattern: string): number | null {
  if (!pattern) return 0;
  const idx = text.indexOf(pattern);
  if (idx === -1) return null;
  let bonus = 32 + pattern.length * 4;
  if (isBoundary(text, idx)) bonus += 14;
  if (idx === 0) bonus += 6;
  return bonus - idx * 0.05 - text.length * 0.01;
}

type ParsedTerm = {
  negated: boolean;
  mode: "fuzzy" | "exact" | "prefix" | "suffix";
  pattern: string;
  caseSensitive: boolean;
};

function parseTerm(raw: string): ParsedTerm | null {
  let token = raw;
  let negated = false;
  if (token.startsWith("!")) {
    negated = true;
    token = token.slice(1);
  }
  if (!token) return null;

  let mode: ParsedTerm["mode"] = "fuzzy";
  if (token.startsWith("'")) {
    mode = "exact";
    token = token.slice(1);
  } else if (token.startsWith("^")) {
    mode = "prefix";
    token = token.slice(1);
  } else if (token.endsWith("$") && token.length > 1) {
    mode = "suffix";
    token = token.slice(0, -1);
  }
  if (!token) return null;

  return {
    negated,
    mode,
    pattern: token,
    caseSensitive: isSmartCaseSensitive(token),
  };
}

function scoreSingleTerm(rawText: string, lowerText: string, term: ParsedTerm): number | null {
  const text = term.caseSensitive ? rawText : lowerText;
  const pattern = term.caseSensitive ? term.pattern : term.pattern.toLowerCase();

  let matched: number | null;
  if (term.mode === "exact") matched = scoreExact(text, pattern);
  else if (term.mode === "prefix") matched = scorePrefix(text, pattern);
  else if (term.mode === "suffix") matched = scoreSuffix(text, pattern);
  else matched = scoreSubsequence(text, pattern);

  if (term.negated) {
    return matched === null ? 0 : null;
  }
  return matched;
}

/**
 * Returns the combined fzf-style score if `text` matches all terms in `query`,
 * or `null` when it does not match.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const rawTerms = query.trim().split(/\s+/).filter(Boolean);
  if (rawTerms.length === 0) return 0;

  const lowerText = text.toLowerCase();
  let total = 0;

  for (const raw of rawTerms) {
    const term = parseTerm(raw);
    if (!term) continue;
    const score = scoreSingleTerm(text, lowerText, term);
    if (score === null) return null;
    total += score;
  }

  return total;
}

/**
 * Filters and ranks `items` descending by fzf-style match score.
 * Returns `items` unchanged when `query` is blank.
 */
export function filterAndRankByFuzzy<T>(items: T[], query: string, getText: (item: T) => string): T[] {
  if (!query.trim()) return items;

  const scored: Array<{ item: T; score: number; index: number }> = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const score = fuzzyScore(query, getText(item));
    if (score !== null) scored.push({ item, score, index });
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.item);
}
