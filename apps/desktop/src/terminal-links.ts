import type { IBuffer, IBufferLine, IBufferRange, ILink, ILinkProvider } from "@xterm/xterm";
import { removeHiddenCharacters } from "./terminal-paste.ts";

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi;
const MAX_LINKS_PER_LINE = 16;
const MAX_URL_LENGTH = 2048;
const MAX_WRAPPED_LINES = 16;

/** A web address that may be opened, or null for anything else. */
export function webAddress(value: string): URL | null {
  if (value.length > MAX_URL_LENGTH || [...value].some((character) => character.charCodeAt(0) < 0x20 || character.charCodeAt(0) === 0x7f)) return null;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function normalizeHttpUrl(candidate: string): string | null {
  if (candidate.length > MAX_URL_LENGTH) return null;
  let value = candidate;
  while (/[.,;:!?)}\]]$/.test(value)) value = value.slice(0, -1);
  return webAddress(value) && value;
}

/** What a link printed by a program says, with the rest of its word when that wraps over several lines. */
export function linkLabel(buffer: Pick<IBuffer, "getLine">, range: IBufferRange): string {
  let row = range.start.y - 1;
  const line = buffer.getLine(row);
  let before = line?.translateToString(false, 0, range.start.x - 1) ?? "";
  let after = line?.translateToString(false, range.end.x) ?? "";
  for (let first = row, steps = 0; steps < MAX_WRAPPED_LINES && buffer.getLine(first)?.isWrapped; steps += 1) before = (buffer.getLine(--first)?.translateToString() ?? "") + before;
  for (let steps = 0; steps < MAX_WRAPPED_LINES && buffer.getLine(row + 1)?.isWrapped; steps += 1) after += buffer.getLine(++row)?.translateToString() ?? "";
  return (/\S*$/.exec(before)?.[0] ?? "") + (line?.translateToString(false, range.start.x - 1, range.end.x) ?? "") + (/^\S*/.exec(after)?.[0] ?? "");
}

/** A host that the text of a link names although the link goes to another one. */
export function misleadingHost(label: string, target: URL): string | null {
  for (const word of removeHiddenCharacters(label).normalize("NFKC").split(/[\s@,;|"'`<>()[\]{}=]+/u)) {
    const [, scheme, name] = /^([a-z][a-z\d+.-]*:\/\/)?([^/?#\\]*)/i.exec(word)!;
    if (!scheme && !/^[\p{L}\p{N}.-]+\.\p{L}[\p{L}\p{N}-]+\.?(?::\d+)?$|^\d+(?:\.\d+){3}(?::\d+)?$/u.test(name)) continue;
    let host;
    try {
      host = new URL(`http://${name}`).hostname.replace(/^www\.|\.$/g, "");
    } catch {
      continue; // Not a host name after all.
    }
    if (target.hostname !== host && !target.hostname.endsWith(`.${host}`)) return host;
  }
  return null;
}

export function findTerminalHttpUrls(line: string): Array<{ text: string; start: number; end: number }> {
  const matches: Array<{ text: string; start: number; end: number }> = [];
  for (const match of line.matchAll(URL_PATTERN)) {
    let candidate = match[0];
    while (/[.,;:!?)}\]]$/.test(candidate)) candidate = candidate.slice(0, -1);
    const text = normalizeHttpUrl(candidate);
    if (!text || match.index == null) continue;
    matches.push({ text, start: match.index, end: match.index + candidate.length });
    if (matches.length >= MAX_LINKS_PER_LINE) break;
  }
  return matches;
}

/** `range` tells where a program printed the link; addresses found in the text have none. */
export interface LinkHandler {
  activate(event: MouseEvent, uri: string, range?: IBufferRange): void;
  hover(event: MouseEvent, uri: string): void;
  leave(): void;
}

export function createTerminalHttpLinkProvider(
  lineSource: (lineIndex: number) => IBufferLine | undefined,
  handler: LinkHandler,
): ILinkProvider {
  return {
    provideLinks(bufferLineNumber, callback) {
      const line = lineSource(bufferLineNumber - 1);
      if (!line) {
        callback([]);
        return;
      }
      const value = line.translateToString(true);
      const matches = findTerminalHttpUrls(value);
      if (matches.length === 0) {
        callback([]);
        return;
      }
      const columns: number[] = [];
      let nextColumn = 0;
      for (let column = 0; column < line.length && columns.length < value.length; column++) {
        const cell = line.getCell(column);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || " ";
        for (let index = 0; index < chars.length; index++) columns.push(column);
        nextColumn = column + cell.getWidth();
      }
      columns.push(nextColumn);
      const links: ILink[] = matches.filter(({ end }) => columns[end] !== undefined).map(({ text, start, end }) => ({
        range: {
          start: { x: columns[start] + 1, y: bufferLineNumber },
          end: { x: columns[end], y: bufferLineNumber },
        },
        text,
        decorations: { pointerCursor: true, underline: true },
        activate: (event) => handler.activate(event, text),
        hover: (event) => handler.hover(event, text),
        leave: () => handler.leave(),
      }));
      callback(links);
    },
  };
}
