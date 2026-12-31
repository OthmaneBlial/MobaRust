/**
 * fzf-style extended fuzzy matcher for session search.
 *
 * Supported query syntax (space-separated AND terms):
 * - `foo`      matches in the chosen modes; without one, any text that contains it
 * - `'foo`     exact substring match
 * - `^foo`     prefix match (start of text or start of a field/word)
 * - `foo$`     suffix match (end of text or end of a field/word)
 * - `!foo`     negated term (excludes matching items; combines with `'`, `^`, `$`)
 *
 * Smart case: case-insensitive unless a term contains an uppercase letter.
 */

const WORD_BOUNDARIES = new Set([" ", "\t", "-", "_", "/", ".", "@", ":", "(", ")", "[", "]", "\\"]);

const MAX_SEPARATOR_GAP = 2;
const MAX_SAME_WORD_GAP = 5;
const SECONDARY_SCORE_FACTOR = 0.5;
const MAX_NOTE_PREVIEW_LENGTH = 72;

export type SearchMode = "word" | "substring" | "fuzzy";

export type FuzzySearchOptions = {
  /** Matching mode for bare terms (defaults to `"substring"`, so that results appear while typing). */
  mode?: SearchMode;
  /** Multiple active matching modes combined with OR; when empty or omitted, falls back to `mode ?? "substring"`. */
  modes?: SearchMode[];
  /** `true` enforces case-sensitive matching, `false` ignores case, `undefined` uses smart case. */
  matchCase?: boolean;
};

export type FuzzySearchFields = {
  /** Full strings used for whole-word, contiguous substring, `'exact`, `^prefix`, and `suffix$` matching. */
  exact: string[];
  /** Tighter segments used for non-contiguous fuzzy subsequence matching (defaults to `exact`). */
  fuzzy?: string[];
  /** Long prose fields (such as session notes): no subsequence fuzzing, down-weighted score. */
  secondary?: string[];
};

function isBoundary(text: string, index: number): boolean {
  return index === 0 || WORD_BOUNDARIES.has(text[index - 1] ?? "");
}

function isEndBoundary(text: string, index: number): boolean {
  return index === text.length || WORD_BOUNDARIES.has(text[index] ?? "");
}

function hasWordBoundaryBetween(text: string, prevIndex: number, nextIndex: number): boolean {
  for (let i = prevIndex + 1; i < nextIndex; i += 1) {
    if (WORD_BOUNDARIES.has(text[i] ?? "")) return true;
  }
  return false;
}

function isSmartCaseSensitive(pattern: string): boolean {
  return /[A-Z]/.test(pattern);
}

function scoreContiguous(text: string, pattern: string): number | null {
  if (!pattern) return 0;
  const exactIndex = text.indexOf(pattern);
  if (exactIndex === -1) return null;
  let bonus = 30 + pattern.length * 4;
  if (isBoundary(text, exactIndex)) bonus += 16;
  if (exactIndex === 0) bonus += 8;
  return bonus - exactIndex * 0.05 - text.length * 0.01;
}

function scoreSubsequence(text: string, pattern: string): number | null {
  if (!pattern) return 0;

  // Prefer contiguous exact substring matches when available.
  const contiguous = scoreContiguous(text, pattern);
  if (contiguous !== null) return contiguous;

  const firstChar = pattern[0];
  let bestScore: number | null = null;
  let searchFrom = 0;

  // Try each occurrence of the first character so an earlier decoy does not hide a tight match later.
  while (searchFrom <= text.length - pattern.length) {
    const firstMatch = text.indexOf(firstChar, searchFrom);
    if (firstMatch === -1) break;
    searchFrom = firstMatch + 1;

    const startsAtBoundary = isBoundary(text, firstMatch);
    let score = 4 + (startsAtBoundary ? 14 : 0);
    let lastMatch = firstMatch;
    let ti = firstMatch + 1;
    let matched = true;

    for (let pi = 1; pi < pattern.length; pi += 1) {
      const ch = pattern[pi];
      let found = -1;
      let cursor = ti;

      while (cursor < text.length) {
        const candidate = text.indexOf(ch, cursor);
        if (candidate === -1) break;
        const gap = candidate - lastMatch - 1;
        if (gap <= MAX_SEPARATOR_GAP) {
          found = candidate;
          break;
        }
        if (
          gap <= MAX_SAME_WORD_GAP &&
          startsAtBoundary &&
          !hasWordBoundaryBetween(text, lastMatch, candidate)
        ) {
          found = candidate;
          break;
        }
        if (gap > MAX_SAME_WORD_GAP) break;
        cursor = candidate + 1;
      }

      if (found === -1) {
        matched = false;
        break;
      }

      score += 4;
      if (found === lastMatch + 1) {
        score += 15;
      } else {
        score -= Math.min(8, found - lastMatch - 1);
      }

      if (isBoundary(text, found)) {
        score += 8;
      } else if (found > 0 && text[found] !== text[found].toLowerCase() && text[found - 1] === text[found - 1].toLowerCase()) {
        score += 8;
      }

      lastMatch = found;
      ti = found + 1;
    }

    if (!matched) continue;
    if (firstMatch === 0) score += 8;
    const candidateScore = score - text.length * 0.01;
    if (bestScore === null || candidateScore > bestScore) bestScore = candidateScore;
  }

  return bestScore;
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

function parseTerm(raw: string, matchCase?: boolean): ParsedTerm | null {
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
    caseSensitive: matchCase ?? isSmartCaseSensitive(token),
  };
}

function scoreWholeWord(text: string, pattern: string): number | null {
  if (!pattern) return 0;
  let start = 0;
  while (start <= text.length - pattern.length) {
    const idx = text.indexOf(pattern, start);
    if (idx === -1) return null;
    const end = idx + pattern.length;
    if (isBoundary(text, idx) && isEndBoundary(text, end)) {
      let bonus = 40 + pattern.length * 4;
      if (idx === 0) bonus += 8;
      if (end === text.length) bonus += 4;
      return bonus - idx * 0.05 - text.length * 0.01;
    }
    start = idx + 1;
  }
  return null;
}

function scoreSingleTermFields(
  exactFields: string[],
  lowerExactFields: string[],
  fuzzyFields: string[],
  lowerFuzzyFields: string[],
  secondaryFields: string[],
  lowerSecondaryFields: string[],
  term: ParsedTerm,
  activeModes: SearchMode[],
): number | null {
  const exactTargets = term.caseSensitive ? exactFields : lowerExactFields;
  const fuzzyTargets = term.caseSensitive ? fuzzyFields : lowerFuzzyFields;
  const secondaryTargets = term.caseSensitive ? secondaryFields : lowerSecondaryFields;
  const pattern = term.caseSensitive ? term.pattern : term.pattern.toLowerCase();

  let best: number | null = null;
  let secondaryBest: number | null = null;
  if (term.mode === "exact") {
    for (const field of exactTargets) {
      const score = scoreExact(field, pattern);
      if (score !== null && (best === null || score > best)) best = score;
    }
    for (const field of secondaryTargets) {
      const score = scoreExact(field, pattern);
      if (score !== null && (secondaryBest === null || score > secondaryBest)) secondaryBest = score;
    }
  } else if (term.mode === "prefix") {
    for (const field of exactTargets) {
      const score = scorePrefix(field, pattern);
      if (score !== null && (best === null || score > best)) best = score;
    }
    for (const field of secondaryTargets) {
      const score = scorePrefix(field, pattern);
      if (score !== null && (secondaryBest === null || score > secondaryBest)) secondaryBest = score;
    }
  } else if (term.mode === "suffix") {
    for (const field of exactTargets) {
      const score = scoreSuffix(field, pattern);
      if (score !== null && (best === null || score > best)) best = score;
    }
    for (const field of secondaryTargets) {
      const score = scoreSuffix(field, pattern);
      if (score !== null && (secondaryBest === null || score > secondaryBest)) secondaryBest = score;
    }
  } else {
    for (const mode of activeModes) {
      if (mode === "word") {
        for (const field of exactTargets) {
          const score = scoreWholeWord(field, pattern);
          if (score !== null && (best === null || score > best)) best = score;
        }
        for (const field of secondaryTargets) {
          const score = scoreWholeWord(field, pattern);
          if (score !== null && (secondaryBest === null || score > secondaryBest)) secondaryBest = score;
        }
      } else if (mode === "substring") {
        for (const field of exactTargets) {
          const score = scoreContiguous(field, pattern);
          if (score !== null && (best === null || score > best)) best = score;
        }
        for (const field of secondaryTargets) {
          const score = scoreContiguous(field, pattern);
          if (score !== null && (secondaryBest === null || score > secondaryBest)) secondaryBest = score;
        }
      } else {
        // Allow contiguous matches on unsplit fields (e.g. `op@192.168`),
        // and restrict non-contiguous subsequence matching to tighter fuzzy segments.
        for (const field of exactTargets) {
          const score = scoreContiguous(field, pattern);
          if (score !== null && (best === null || score > best)) best = score;
        }
        for (const field of fuzzyTargets) {
          const score = scoreSubsequence(field, pattern);
          if (score !== null && (best === null || score > best)) best = score;
        }
        // Keep prose secondary fields contiguous to avoid subsequence noise.
        for (const field of secondaryTargets) {
          const score = scoreContiguous(field, pattern);
          if (score !== null && (secondaryBest === null || score > secondaryBest)) secondaryBest = score;
        }
      }
    }
  }

  if (term.negated) {
    return best === null && secondaryBest === null ? 0 : null;
  }
  if (secondaryBest === null) return best;
  const weightedSecondary = secondaryBest * SECONDARY_SCORE_FACTOR;
  return best === null || weightedSecondary > best ? weightedSecondary : best;
}

/**
 * Returns the combined match score if `fields` match all terms in `query`,
 * or `null` when any term fails to match.
 */
export function fuzzyScoreFields(
  query: string,
  fields: string[] | FuzzySearchFields,
  options?: FuzzySearchOptions,
): number | null {
  const rawTerms = query.trim().split(/\s+/).filter(Boolean);
  if (rawTerms.length === 0) return 0;

  const activeModes: SearchMode[] = options?.modes?.length ? options.modes : [options?.mode ?? "substring"];
  const exactFields = Array.isArray(fields) ? fields : fields.exact;
  const fuzzyFields = Array.isArray(fields) ? fields : (fields.fuzzy ?? fields.exact);
  const secondaryFields = Array.isArray(fields) ? [] : (fields.secondary ?? []);
  const lowerExactFields = exactFields.map((field) => field.toLowerCase());
  const lowerFuzzyFields = fuzzyFields === exactFields ? lowerExactFields : fuzzyFields.map((field) => field.toLowerCase());
  const lowerSecondaryFields = secondaryFields.map((field) => field.toLowerCase());
  let total = 0;

  for (const raw of rawTerms) {
    const term = parseTerm(raw, options?.matchCase);
    if (!term) continue;
    const score = scoreSingleTermFields(
      exactFields,
      lowerExactFields,
      fuzzyFields,
      lowerFuzzyFields,
      secondaryFields,
      lowerSecondaryFields,
      term,
      activeModes,
    );
    if (score === null) return null;
    total += score;
  }

  return total;
}

function findTermIndex(text: string, term: ParsedTerm, activeModes: SearchMode[]): number {
  const haystack = term.caseSensitive ? text : text.toLowerCase();
  const needle = term.caseSensitive ? term.pattern : term.pattern.toLowerCase();
  if (!needle) return -1;

  const findWithBoundary = (needStart: boolean, needEnd: boolean): number => {
    let start = 0;
    while (start <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, start);
      if (idx === -1) return -1;
      if ((!needStart || isBoundary(haystack, idx)) && (!needEnd || isEndBoundary(haystack, idx + needle.length))) return idx;
      start = idx + 1;
    }
    return -1;
  };

  if (term.mode === "prefix") return findWithBoundary(true, false);
  if (term.mode === "suffix") return findWithBoundary(false, true);
  if (term.mode === "exact") return haystack.indexOf(needle);

  let best = -1;
  for (const mode of activeModes) {
    const idx = mode === "word" ? findWithBoundary(true, true) : haystack.indexOf(needle);
    if (idx !== -1 && (best === -1 || idx < best)) best = idx;
  }
  return best;
}

/**
 * Extracts a short single-line excerpt around the first matching positive term
 * in a note so note-only hits can show why they matched.
 */
export function noteMatchPreview(note: string, query: string, options?: FuzzySearchOptions): string | null {
  const clean = note.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const rawTerms = query.trim().split(/\s+/).filter(Boolean);
  if (rawTerms.length === 0) return null;

  const activeModes: SearchMode[] = options?.modes?.length ? options.modes : [options?.mode ?? "substring"];
  let matchStart = -1;
  let matchLen = 0;
  for (const raw of rawTerms) {
    const term = parseTerm(raw, options?.matchCase);
    if (!term || term.negated) continue;
    const idx = findTermIndex(clean, term, activeModes);
    if (idx !== -1) {
      matchStart = idx;
      matchLen = term.pattern.length;
      break;
    }
  }
  if (matchStart === -1) return null;
  if (clean.length <= MAX_NOTE_PREVIEW_LENGTH) return clean;

  const pad = Math.max(0, Math.floor((MAX_NOTE_PREVIEW_LENGTH - matchLen) / 2));
  let start = Math.max(0, matchStart - pad);
  let end = Math.min(clean.length, start + MAX_NOTE_PREVIEW_LENGTH);
  if (end === clean.length) start = Math.max(0, end - MAX_NOTE_PREVIEW_LENGTH);

  if (start > 0) {
    const space = clean.indexOf(" ", start);
    if (space !== -1 && space < matchStart && space - start <= 12) start = space + 1;
  }
  if (end < clean.length) {
    const space = clean.lastIndexOf(" ", end);
    if (space > matchStart + matchLen && end - space <= 12) end = space;
  }

  return `${start > 0 ? "…" : ""}${clean.slice(start, end).trim()}${end < clean.length ? "…" : ""}`;
}

/**
 * Returns the combined match score if `text` matches all terms in `query`,
 * or `null` when it does not match.
 */
export function fuzzyScore(query: string, text: string, options?: FuzzySearchOptions): number | null {
  return fuzzyScoreFields(query, [text], options);
}

/**
 * Filters and ranks `items` descending by match score across fields.
 * Returns `items` unchanged when `query` is blank.
 */
export function filterAndRankByFuzzyFields<T>(
  items: T[],
  query: string,
  getFields: (item: T) => string[] | FuzzySearchFields,
  options?: FuzzySearchOptions,
): T[] {
  if (!query.trim()) return items;

  const scored: Array<{ item: T; score: number; index: number }> = [];
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const score = fuzzyScoreFields(query, getFields(item), options);
    if (score !== null) scored.push({ item, score, index });
  }

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.item);
}

/** The found items in the order of the list they came from, instead of best match first. */
export function inListOrder<T>(items: T[], found: T[]): T[] {
  const kept = new Set(found);
  return items.filter((item) => kept.has(item));
}

/**
 * Filters and ranks `items` descending by match score.
 * Returns `items` unchanged when `query` is blank.
 */
export function filterAndRankByFuzzy<T>(
  items: T[],
  query: string,
  getText: (item: T) => string,
  options?: FuzzySearchOptions,
): T[] {
  return filterAndRankByFuzzyFields(items, query, (item) => [getText(item)], options);
}
