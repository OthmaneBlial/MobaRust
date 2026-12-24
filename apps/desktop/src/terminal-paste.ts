import { t } from "./i18n.ts";

const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/u;
// Characters nobody can see: controls, zero-width and direction characters, fillers and odd spaces.
const HIDDEN = "(?![\\t\\r\\n])[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\p{DI}\\u00a0\\u2000-\\u200a\\u202f\\u205f\\u2800]";
// Emoji are built with some of the same characters and are left alone.
const PICTURE = "\\p{Extended_Pictographic}[\\p{Emoji_Modifier}\\ufe0f]*";
const EMOJI = `${PICTURE}(?:\\u200d${PICTURE})*|[0-9#*]\\ufe0f\\u20e3`;
const HIDDEN_PARTS = () => new RegExp(`${EMOJI}|(?<hidden>${HIDDEN})`, "gu");
const ODD_SPACE = /[\u00a0\u2000-\u200a\u202f\u205f]/u;

const NAMES: Record<number, [short: string, name: string]> = {
  0x00: ["NUL", t("null character")], 0x07: ["BEL", t("bell")], 0x08: ["BS", t("backspace")], 0x1b: ["ESC", t("escape")], 0x7f: ["DEL", t("delete")],
  0xa0: ["NBSP", t("non-breaking space")], 0xad: ["SHY", t("soft hyphen")], 0x61c: ["ALM", t("Arabic letter mark")],
  0x200b: ["ZWSP", t("zero-width space")], 0x200c: ["ZWNJ", t("zero-width non-joiner")], 0x200d: ["ZWJ", t("zero-width joiner")],
  0x200e: ["LRM", t("left-to-right mark")], 0x200f: ["RLM", t("right-to-left mark")],
  0x202a: ["LRE", t("left-to-right embedding")], 0x202b: ["RLE", t("right-to-left embedding")], 0x202c: ["PDF", t("end of direction change")],
  0x202d: ["LRO", t("left-to-right override")], 0x202e: ["RLO", t("right-to-left override")], 0x202f: ["NNBSP", t("narrow non-breaking space")],
  0x2060: ["WJ", t("word joiner")], 0x2066: ["LRI", t("left-to-right isolate")], 0x2067: ["RLI", t("right-to-left isolate")],
  0x2068: ["FSI", t("direction isolate")], 0x2069: ["PDI", t("end of direction isolate")], 0xfeff: ["BOM", t("byte order mark")],
};

function nameHidden(character: string): [short: string, name: string] {
  const code = character.codePointAt(0)!;
  const control = `${String.fromCharCode(code + 64)}`;
  const unicode = `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
  return NAMES[code] ?? (code < 0x20 ? [`^${control}`, `Ctrl+${control}`] : [unicode, unicode]);
}

/** Return true when clipboard text contains a shell or Unicode line boundary. */
export function isMultilineTerminalPaste(data: string): boolean {
  return LINE_BREAK.test(data);
}

/**
 * Text with several lines or with characters nobody can see is shown first,
 * unless the user turned that check off in the settings.
 */
export function shouldConfirmTerminalPaste(data: string, confirmationEnabled: boolean): boolean {
  return confirmationEnabled && (isMultilineTerminalPaste(data) || hiddenCharacters(data).size > 0);
}

/** The names of the hidden characters in `data` and how often each occurs. */
export function hiddenCharacters(data: string): Map<string, number> {
  const found = new Map<string, number>();
  for (const { groups } of data.matchAll(HIDDEN_PARTS())) {
    if (!groups?.hidden) continue;
    const [, name] = nameHidden(groups.hidden);
    found.set(name, (found.get(name) ?? 0) + 1);
  }
  return found;
}

/** Odd spaces become ordinary ones, the other hidden characters go. */
export function removeHiddenCharacters(data: string): string {
  return data.replace(HIDDEN_PARTS(), (part, ...rest) => (rest.at(-1) as { hidden?: string }).hidden === undefined ? part : ODD_SPACE.test(part) ? " " : "");
}

/** The lines of a paste, and whether a line break follows the last one. */
export function pasteLines(data: string): { lines: string[]; endsWithBreak: boolean } {
  const lines = data.split(new RegExp(LINE_BREAK, "gu"));
  const endsWithBreak = lines.length > 1 && lines.at(-1) === "";
  return { lines: endsWithBreak ? lines.slice(0, -1) : lines, endsWithBreak };
}

export type PastePart = { text: string } | { short: string; name: string };

/** One line as text and named signs for what cannot be seen. */
export function pasteParts(line: string): PastePart[] {
  const parts: PastePart[] = [];
  let at = 0;
  const add = (end: number, sign?: PastePart) => {
    if (end > at) parts.push({ text: line.slice(at, end) });
    if (sign) parts.push(sign);
  };
  for (const { 0: match, index, groups } of line.matchAll(new RegExp(`(?<tab>\\t)|${HIDDEN_PARTS().source}`, "gu"))) {
    if (!groups?.tab && !groups?.hidden) continue;
    const [short, name] = groups.tab ? ["\u21e5", t("tab")] : nameHidden(match);
    add(index, { short, name });
    at = index + match.length;
  }
  add(line.length);
  return parts;
}
