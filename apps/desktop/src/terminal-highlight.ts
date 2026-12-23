import type { IBuffer, IBufferLine, IDecoration, IMarker, ITheme, Terminal } from "@xterm/xterm";

export type HighlightSet = "off" | "generic" | "linux" | "network" | "custom";
export type Highlighting = { set: HighlightSet; rules: string };
/** Start and end in the text of a line, and a color name or #rrggbb. */
export type HighlightSpan = [start: number, end: number, color: string];

/** One UTF-16 unit of a line and the cell it is drawn in. */
export type TextUnit = { row: number; column: number; width: number; plain: boolean };
export type CellRun = { row: number; x: number; width: number };

const MIN_PAUSE_MS = 80;
// A scan is followed by a pause four times as long, so it never takes more than a fifth of the time.
const PAUSE_FACTOR = 4;
const MAX_ROWS_PER_LINE = 50;

export function highlightColor(color: string, theme: ITheme): string | undefined {
  return color.startsWith("#") ? color : color === "gray" ? theme.brightBlack : theme[color as "red" | "yellow" | "green" | "cyan" | "blue" | "magenta"];
}

/** The cells of a match, or only those that the program left in its default colors. */
export function cellRuns(units: TextUnit[], start: number, end: number, onlyPlain: boolean): CellRun[] {
  const runs: CellRun[] = [];
  for (const { row, column, width, plain } of units.slice(start, end)) {
    const last = runs.at(-1);
    const next = last?.row === row ? last.x + last.width : -1;
    if ((onlyPlain && !plain) || column < next) continue;
    if (last && column === next) last.width += width;
    else runs.push({ row, x: column, width });
  }
  return runs;
}

/** How much of a row holds text. A wide character that goes to the next row leaves the last cell empty. */
function usedColumns(line: IBufferLine, next: IBufferLine | undefined): number {
  const gap = next?.isWrapped && next.getCell(0)?.getWidth() === 2 && line.getCell(line.length - 1)?.getCode() === 0;
  return gap ? line.length - 1 : line.length;
}

/** The text that starts on row `start`, over all the rows it wraps to, without the empty cells after it. */
export function readLine(buffer: IBuffer, start: number, maxRows: number): { rows: number; text: string } {
  let text = "";
  let rows = 0;
  let line = buffer.getLine(start);
  let next: IBufferLine | undefined;
  do {
    rows += 1;
    next = buffer.getLine(start + rows);
    text += line?.translateToString(!next?.isWrapped, 0, usedColumns(line, next)) ?? "";
    line = next;
  } while (rows < maxRows && next?.isWrapped);
  return { rows, text };
}

/** Which cell every character of that text is in. */
export function readUnits(buffer: IBuffer, start: number, rows: number): TextUnit[] {
  const units: TextUnit[] = [];
  for (let row = 0; row < rows; row += 1) {
    const line = buffer.getLine(start + row);
    const columns = line ? usedColumns(line, buffer.getLine(start + row + 1)) : 0;
    for (let column = 0; line && column < columns;) {
      const cell = line.getCell(column);
      const width = cell?.getWidth() || 1;
      const plain = Boolean(cell?.isFgDefault() && cell.isBgDefault() && !cell.isInverse());
      for (let unit = 0; unit < (cell?.getChars().length || 1); unit += 1) units.push({ row, column, width, plain });
      column += width;
    }
  }
  return units;
}

type Entry = { marker: IMarker; text: string; decorations: IDecoration[]; markers: IMarker[] };

/** Colors the lines in view. The terminal text itself never changes. */
export function createHighlighter(terminal: Terminal, match: (highlighting: Highlighting, lines: string[]) => Promise<HighlightSpan[][]>) {
  let chosen: Highlighting | null = null;
  let theme: ITheme = {};
  let version = "";
  let entries: Entry[] = [];
  let timer: number | undefined;
  let running = false;
  let again = false;
  let nextScan = 0;

  const release = (entry: Entry) => {
    entry.decorations.forEach((decoration) => decoration.dispose());
    entry.markers.forEach((marker) => marker.dispose());
    entry.marker.dispose();
  };
  const clear = () => { entries.forEach(release); entries = []; };
  const markerAt = (line: number) => {
    const { baseY, cursorY } = terminal.buffer.active;
    return terminal.registerMarker(line - baseY - cursorY);
  };

  const paint = (entry: Entry, spans: HighlightSpan[]) => {
    const buffer = terminal.buffer.active;
    const start = entry.marker.line;
    if (!spans.length || entry.marker.isDisposed || start < 0) return;
    const { rows, text } = readLine(buffer, start, MAX_ROWS_PER_LINE);
    // Printed over in the meantime: the next scan sees the new text.
    if (text !== entry.text) return;
    const units = readUnits(buffer, start, rows);
    const rowMarkers = new Map([[0, entry.marker]]);
    for (const [from, to, color] of spans) {
      const foregroundColor = highlightColor(color, theme);
      if (!foregroundColor) continue;
      for (const { row, x, width } of cellRuns(units, from, to, true)) {
        let marker = rowMarkers.get(row);
        if (!marker) {
          marker = markerAt(start + row);
          if (!marker) continue;
          rowMarkers.set(row, marker);
          entry.markers.push(marker);
        }
        const decoration = terminal.registerDecoration({ marker, x, width, foregroundColor });
        if (decoration) entry.decorations.push(decoration);
      }
    }
  };

  const scan = async () => {
    const buffer = terminal.buffer.active;
    const highlighting = chosen;
    // Full-screen programs bring their own colors.
    if (!highlighting || buffer.type !== "normal") return;
    const top = buffer.viewportY;
    const bottom = Math.min(buffer.length, top + terminal.rows);
    let line = top;
    while (line > 0 && top - line < MAX_ROWS_PER_LINE && buffer.getLine(line)?.isWrapped) line -= 1;
    const known = new Map(entries.filter((entry) => !entry.marker.isDisposed).map((entry) => [entry.marker.line, entry]));
    const kept: Entry[] = [];
    const wanted: Entry[] = [];
    while (line < bottom) {
      const { rows, text } = readLine(buffer, line, MAX_ROWS_PER_LINE);
      const entry = known.get(line);
      if (entry?.text === text) {
        kept.push(entry);
        known.delete(line);
      } else if (text.trim()) {
        const marker = markerAt(line);
        if (marker) wanted.push({ marker, text, decorations: [], markers: [] });
      }
      line += rows;
    }
    known.forEach(release);
    entries = [...kept, ...wanted];
    if (!wanted.length) return;
    const found = await match(highlighting, wanted.map((entry) => entry.text));
    if (chosen === highlighting) wanted.forEach((entry, index) => paint(entry, found[index] ?? []));
  };

  const schedule = () => {
    if (!chosen || timer !== undefined) return;
    if (running) { again = true; return; }
    timer = window.setTimeout(async () => {
      timer = undefined;
      running = true;
      const began = performance.now();
      try {
        await scan();
      } catch (error) {
        console.error("Highlighting stopped", error);
        chosen = null;
      }
      running = false;
      const ended = performance.now();
      nextScan = ended + Math.max(MIN_PAUSE_MS, PAUSE_FACTOR * (ended - began));
      if (again) { again = false; schedule(); }
    }, Math.max(0, nextScan - performance.now()));
  };
  const render = terminal.onRender(schedule);
  const bufferChange = terminal.buffer.onBufferChange(clear);

  return {
    update(highlighting: Highlighting, nextTheme: ITheme) {
      const next = JSON.stringify([highlighting, nextTheme]);
      if (next === version) return;
      version = next;
      clear();
      theme = nextTheme;
      chosen = highlighting.set === "off" ? null : { ...highlighting };
      schedule();
    },
    dispose() {
      chosen = null;
      window.clearTimeout(timer);
      render.dispose();
      bufferChange.dispose();
      clear();
    },
  };
}

export type Highlighter = ReturnType<typeof createHighlighter>;
