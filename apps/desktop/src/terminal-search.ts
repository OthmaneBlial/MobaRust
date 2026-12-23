import { invoke } from "@tauri-apps/api/core";
import type { IBuffer, IDecoration, IMarker, Terminal } from "@xterm/xterm";
import { IS_TAURI } from "./runtime.ts";
import { cellRuns, readLine, readUnits, type CellRun, type TextUnit } from "./terminal-highlight.ts";

export type SearchQuery = { text: string; regex: boolean; caseSensitive: boolean };
/** `index` counts from 0 and is -1 without a match. `problem` tells what is wrong with an expression. */
export type SearchResult = { index: number; count: number; problem?: string };
/** The number of a line, then start and end in its text. */
type Found = [line: number, start: number, end: number];
/** A line starts on `row` and takes `rows`. `start` and `end` are in its text. */
type Match = { row: number; rows: number; start: number; end: number };
interface TerminalSearch {
  /** Marks all matches and shows the first one from the top of the view. New output is searched too. */
  find(query: SearchQuery, onResult: (result: SearchResult) => void): void;
  /** Shows the next or the previous match. */
  move(step: 1 | -1): Promise<void>;
  stop(): void;
}

/** The newest matches are kept. The same number as in Rust. */
export const MAX_MATCHES = 100_000;
export const NO_MATCH: SearchResult = { index: -1, count: 0 };
// Black on yellow and on orange is easy to read with every color scheme.
const COLORS = { foregroundColor: "#000000", layer: "top" } as const;
const FOUND = "#f2d479";
const CURRENT = "#ff9a4d";
// With new output the next search waits this long, or four times as long as the last one took.
const MIN_PAUSE_MS = 200;
const PAUSE_FACTOR = 4;

export async function findInLines({ text, regex, caseSensitive }: SearchQuery, lines: string[]): Promise<Found[]> {
  // An expression can be so costly that it would freeze the window here. Rust takes linear time.
  if (regex && IS_TAURI) return invoke<Found[]>("find_in_lines", { pattern: text, caseSensitive, lines });
  const pattern = new RegExp(regex ? text : text.trim().replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), caseSensitive ? "gu" : "giu");
  const found: Found[] = [];
  for (const [index, line] of lines.entries()) {
    for (const match of line.matchAll(pattern)) {
      if (!match[0]) continue;
      if (found.length === 2 * MAX_MATCHES) found.splice(0, MAX_MATCHES);
      found.push([index, match.index, match.index + match[0].length]);
    }
  }
  return found.slice(-MAX_MATCHES);
}

const searchOf = new WeakMap<Terminal, TerminalSearch>();
export const terminalSearch = (terminal: Terminal | undefined) => terminal && searchOf.get(terminal);

/** Finds text in the whole scrollback. The terminal itself never changes. */
export function addTerminalSearch(terminal: Terminal, find = findInLines): () => void {
  let query: SearchQuery | null = null;
  let answered: SearchQuery | null = null;
  let onResult: (result: SearchResult) => void = () => undefined;
  let matches: Match[] = [];
  let current = -1;
  let anchor: IMarker | undefined; // Stays with the current match when lines move.
  let marks: IDecoration[] = [];
  let markers = new Map<number, IMarker>();
  let marked = { top: 0, bottom: 0 };
  let line: { row: number; units: TextUnit[] } | undefined;
  let content: { rows: number[]; lines: string[]; length: number } | undefined; // Read again after new output.
  let changed = false;
  let searching: Promise<void> | null = null;
  let timer: number | undefined;
  let pause = MIN_PAUSE_MS;

  const markerAt = (row: number) => terminal.registerMarker(row - terminal.buffer.active.baseY - terminal.buffer.active.cursorY);
  const unitsOf = ({ row, rows }: Match) => {
    if (line?.row !== row) line = { row, units: readUnits(terminal.buffer.active, row, rows) };
    return line.units;
  };
  const cellsOf = (match: Match): CellRun[] => cellRuns(unitsOf(match), match.start, match.end, false).map((run) => ({ ...run, row: match.row + run.row }));

  const unmark = () => {
    marks.forEach((mark) => mark.dispose());
    markers.forEach((marker) => marker.dispose());
    marks = [];
    markers = new Map();
  };
  /** Marks the matches in view and one screen above and below. */
  const mark = () => {
    unmark();
    const { viewportY } = terminal.buffer.active;
    const { top, bottom } = marked = { top: viewportY - terminal.rows, bottom: viewportY + 2 * terminal.rows };
    const near = (match: Match) => {
      if (match.row >= bottom || match.row + match.rows <= top) return false;
      const units = unitsOf(match);
      return match.row + (units[match.start]?.row ?? 0) < bottom && match.row + (units[match.end - 1]?.row ?? 0) >= top;
    };
    const add = ({ row, x, width }: CellRun, backgroundColor: string) => {
      if (row < top || row >= bottom) return;
      const marker = markers.get(row) ?? markerAt(row);
      markers.set(row, marker);
      const decoration = terminal.registerDecoration({ ...COLORS, marker, x, width, backgroundColor });
      if (decoration) marks.push(decoration);
    };
    const runs: CellRun[] = [];
    matches.forEach((match, index) => {
      if (index === current || !near(match)) return;
      for (const run of cellsOf(match)) {
        const last = runs.at(-1);
        // One mark is enough for matches that touch: "." matches every character.
        if (last?.row === run.row && last.x + last.width === run.x) last.width += run.width;
        else runs.push(run);
      }
    });
    runs.forEach((run) => add(run, FOUND));
    if (matches[current]) cellsOf(matches[current]).forEach((run) => add(run, CURRENT));
  };

  const setCurrent = (index: number) => {
    current = index;
    anchor?.dispose();
    anchor = matches[index] && markerAt(matches[index].row);
  };
  /** Selects the current match and scrolls to it when it is out of view. */
  const show = () => {
    const cells = cellsOf(matches[current]);
    const [first, last] = [cells[0], cells.at(-1)];
    if (!first || !last) return;
    terminal.select(first.x, first.row, (last.row - first.row) * terminal.cols + last.x + last.width - first.x);
    const { viewportY } = terminal.buffer.active;
    if (first.row < viewportY || first.row >= viewportY + terminal.rows) terminal.scrollLines(first.row - viewportY - Math.floor(terminal.rows / 2));
  };
  const report = (problem?: string) => onResult({ index: current, count: matches.length, ...(problem ? { problem } : {}) });

  const readAll = (buffer: IBuffer) => {
    const all: typeof content = { rows: [], lines: [], length: buffer.length };
    for (let row = 0; row < all.length;) {
      const { rows, text } = readLine(buffer, row, Infinity);
      all.rows.push(row);
      all.lines.push(text);
      row += rows;
    }
    return all;
  };

  const search = async () => {
    const asked = query;
    if (!asked) return;
    const began = performance.now();
    const buffer = terminal.buffer.active;
    if (changed || !content) content = readAll(buffer);
    changed = false;
    const { rows, lines, length } = content;
    const here = markerAt(buffer.baseY + buffer.cursorY);
    const before = here.line;
    let found: Found[] = [];
    let problem: string | undefined;
    try {
      found = await find(asked, lines);
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error);
    }
    // Lines that left the top of the scrollback in the meantime.
    const dropped = here.isDisposed ? before + 1 : before - here.line;
    here.dispose();
    if (query !== asked || terminal.buffer.active !== buffer) return;

    const { viewportY } = buffer;
    const rowOf = ({ row, start }: { row: number; start: number }) => row + Math.floor(start / terminal.cols);
    const isNew = asked !== answered;
    const last = anchor && !anchor.isDisposed ? { row: anchor.line, start: matches[current]?.start ?? 0 } : undefined;
    const stay = last && (!isNew || (rowOf(last) >= viewportY && rowOf(last) < viewportY + terminal.rows));
    matches = found
      .map(([index, start, end]) => ({ row: rows[index] - dropped, rows: (rows[index + 1] ?? length) - rows[index], start, end }))
      .filter(({ row }) => row >= 0);
    line = undefined;
    // Stays at the match in view. Else the first one from the top of the view, or the last one before it.
    const next = matches.findIndex((match) => stay ? match.row > last.row || (match.row === last.row && match.start >= last.start) : rowOf(match) >= viewportY);
    setCurrent(next < 0 ? matches.length - 1 : next);
    answered = asked;
    pause = Math.max(MIN_PAUSE_MS, PAUSE_FACTOR * (performance.now() - began));
    if (isNew && current >= 0) show();
    else if (isNew) terminal.clearSelection();
    mark();
    report(problem);
  };
  const run = () => searching ??= (async () => {
    try {
      do await search(); while (query && query !== answered);
    } finally {
      searching = null;
    }
    if (changed) later();
  })();
  const later = () => {
    changed = true;
    if (!query || timer !== undefined) return;
    timer = window.setTimeout(() => { timer = undefined; if (changed) void run(); }, pause);
  };

  const listeners = [
    terminal.onWriteParsed(later),
    terminal.onResize(later),
    terminal.buffer.onBufferChange(() => { unmark(); anchor?.dispose(); later(); }),
    terminal.onRender(() => {
      if (!query) return;
      const { viewportY, length: now } = terminal.buffer.active;
      const half = terminal.rows / 2;
      if (content && now !== content.length) later(); // The setting for the scrollback changed.
      else if (!changed && (viewportY - half < marked.top || viewportY + terminal.rows + half > marked.bottom)) mark();
    }),
  ];

  const stop = () => {
    query = answered = null;
    window.clearTimeout(timer);
    timer = content = undefined;
    matches = [];
    setCurrent(-1);
    unmark();
  };
  searchOf.set(terminal, {
    find(next, listener) {
      onResult = listener;
      if (next === query) return;
      if (next.regex ? next.text : next.text.trim()) {
        query = next;
        void run();
      } else {
        stop();
        report();
      }
    },
    async move(step) {
      if (changed || searching) await run();
      if (!matches.length) return;
      setCurrent((current + step + matches.length) % matches.length);
      show();
      mark();
      report();
    },
    stop,
  });
  return () => {
    listeners.forEach((listener) => listener.dispose());
    stop();
  };
}
