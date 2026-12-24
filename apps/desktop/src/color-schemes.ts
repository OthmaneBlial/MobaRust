import type { ITheme } from "@xterm/xterm";
import { t } from "./i18n.ts";

/** Colors are written as #rrggbb. The 16 are black, red, green, yellow, blue, magenta, cyan and white, then the bright ones. */
export type ColorScheme = {
  name: string;
  foreground: string;
  background: string;
  cursor: string;
  selection?: string | null;
  colors: string[];
};
/** One the user made or imported. Sessions refer to the id, so the name can change. */
export type OwnColorScheme = ColorScheme & { id: string };

const names = [t("Black"), t("Red"), t("Green"), t("Yellow"), t("Blue"), t("Magenta"), t("Cyan"), t("White")];
export const colorNames = [...names, ...names.map((name) => t("Bright {value}", { value: name.toLowerCase() }))];

const scheme = (name: string, background: string, foreground: string, cursor: string, colors: string, selection?: string): ColorScheme =>
  ({ name, background, foreground, cursor, selection, colors: colors.split(" ") });

/** Red to cyan have a contrast of at least 4:1 with the background, or 7:1 for high contrast; a test checks it. */
export const builtInSchemes: Record<string, ColorScheme> = {
  dark: scheme(t("Dark"), "#1d1e20", "#dddbd4", "#ee6a2c", "#25272a #e5534b #5cba6e #e7b53c #6a9fe8 #c77fd6 #4fbfb0 #dddbd4 #7c7f84 #f0756d #7dd08d #f2cb6a #8db8f0 #d9a0e4 #75d3c6 #f4f2ec", "#4a3a30"),
  light: scheme(t("Light"), "#fbfaf7", "#26272a", "#c4501a", "#26272a #b8352d #2b7a3d #8a640a #2f62b3 #8b3fa0 #1d746a #dedcd6 #686b70 #c9463d #378a4a #9a700c #3b72c4 #9c50b0 #25867a #ffffff", "#ecd3c3"),
  highContrast: scheme(t("High contrast"), "#08090b", "#ffffff", "#ffea50", "#151619 #ff847b #8cefa6 #f7e55c #89baff #ef9eff #6fece8 #f6f7fa #a4abba #ffb2a9 #b1ffc4 #fff299 #b3d1ff #ffc4fe #b7fffb #ffffff", "#394878"),
  highContrastLight: scheme(t("High contrast, light"), "#ffffff", "#000000", "#0033cc", "#000000 #a50219 #035e16 #654d02 #02509d #8b1693 #025a5b #e1e1e1 #595959 #a92327 #026719 #6e5501 #0257ab #8b3192 #046363 #ffffff", "#b9d2ff"),
  midnight: scheme(t("Midnight"), "#0d1729", "#cdd4df", "#7fb4ff", "#1a2539 #ea7e76 #5eae62 #c1981e #609fef #cc83d1 #0dafaf #c5cbd7 #7a828f #fea79f #8ace8c #ddba62 #90c1ff #e8a8eb #49d0d0 #f2f6fc"),
  forest: scheme(t("Forest"), "#112018", "#d3dcce", "#a9d86e", "#1f2e26 #e58881 #7caf67 #c09e44 #6fa5e9 #cb8cce #30b5a0 #cad4c6 #7e8979 #feafa8 #a3cf91 #dec078 #9bc6fe #e8b1ea #71d4c2 #f9fef6"),
  dusk: scheme(t("Dusk"), "#241528", "#e0d3de", "#ff9ecb", "#332338 #eb827a #64b167 #c29b2c #8b9af2 #ce87d2 #03b1bf #d8cad6 #8e7f8c #feaca4 #8fd091 #dfbd69 #b0befe #eaaced #55d2df #fef7fd"),
  espresso: scheme(t("Espresso"), "#231a14", "#e3d7c6", "#f0a35a", "#312822 #df8b7d #73af74 #bc9d4e #65a7dd #c68ec9 #36b1b1 #dbcebe #908371 #fab0a3 #9bcf9c #dbc07e #90c8f8 #e4b2e6 #74d1d1 #fffaf5"),
  amber: scheme(t("Amber screen"), "#190e03", "#efbd6b", "#ffc247", "#271c0e #e07e5f #9c9d2e #ba9321 #cf8933 #db824c #ad9823 #e7b563 #a57306 #f9a388 #bbbd66 #d6b560 #e9ad69 #f5a67a #cbb961 #ffedd3"),
  sand: scheme(t("Sand"), "#f7efe0", "#3f3024", "#a8541c", "#2d1f13 #a5433f #22712b #7b5f00 #2863ab #8b4990 #066e6e #d9d2c3 #776353 #a7534e #3b793f #866801 #3d6dab #905893 #027979 #faf6ef"),
  ice: scheme(t("Ice"), "#eff6fb", "#253242", "#1f6fd1", "#1a2636 #af413e #157624 #7f6204 #2066b7 #934898 #017272 #d1d9dd #596b82 #b0534d #367e3b #8a6b06 #3971b5 #97589b #087c7c #f9fcff"),
};

/** What settings and sessions store for one of the user's own schemes. */
export const ownSchemeId = ({ id }: OwnColorScheme) => `my:${id}`;

export function schemeById(id: string | null | undefined, own: OwnColorScheme[] = []): ColorScheme | undefined {
  return own.find((scheme) => ownSchemeId(scheme) === id) ?? (id && Object.hasOwn(builtInSchemes, id) ? builtInSchemes[id] : undefined);
}

const channels = (color: string) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
const hex = (values: number[]) => `#${values.map((value) => Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, "0")).join("")}`;

const themes = new WeakMap<ColorScheme, ITheme>();
/** The same object for the same scheme, so nothing is drawn again without a reason. */
export function schemeTheme(scheme: ColorScheme): ITheme {
  let theme = themes.get(scheme);
  if (!theme) {
    const { background, foreground, cursor, colors } = scheme;
    const front = channels(foreground);
    const selection = scheme.selection ?? hex(channels(background).map((value, index) => value + (front[index] - value) * 0.25));
    const [black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite] = colors;
    theme = { background, foreground, cursor, cursorAccent: background, selectionBackground: selection, black, red, green, yellow, blue, magenta, cyan, white, brightBlack, brightRed, brightGreen, brightYellow, brightBlue, brightMagenta, brightCyan, brightWhite };
    themes.set(scheme, theme);
  }
  return theme;
}

export function contrast(one: string, other: string): number {
  const [light, dark] = [one, other].map((color) => {
    const [red, green, blue] = channels(color).map((value) => value / 255).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  }).sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

export const isDark = (color: string) => contrast(color, "#ffffff") > contrast(color, "#000000");

/** A valid name that no scheme in the list has, ignoring case. */
export function freeName(wanted: string, taken: ColorScheme[]): string {
  const base = wanted.replace(/\p{Cc}/gu, " ").trim().slice(0, 70).trim() || t("Colors");
  const used = new Set(taken.map(({ name }) => name.toLowerCase()));
  let name = base;
  for (let index = 2; used.has(name.toLowerCase()); index += 1) name = `${base} ${index}`;
  return name;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const color = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  const full = short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : value;
  return /^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i.test(full) ? full.slice(0, 7).toLowerCase() : undefined;
};

function complete(name: string, [background, foreground, cursor, selection]: Array<string | undefined>, colors: Array<string | undefined>): ColorScheme | null {
  if (!background || !foreground || colors.length !== 16 || colors.some((value) => !value)) return null;
  return { name, background, foreground, cursor: cursor ?? foreground, ...(selection ? { selection } : {}), colors: colors as string[] };
}

const terminalKeys = ["black", "red", "green", "yellow", "blue", "purple", "cyan", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightPurple", "brightCyan", "brightWhite"];
/** A scheme of Windows Terminal. */
function fromWindowsTerminal(item: Json, name: string): ColorScheme | null {
  return complete(typeof item.name === "string" ? item.name : name, [item.background, item.foreground, item.cursorColor, item.selectionBackground].map(color), terminalKeys.map((key) => color(item[key])));
}

/** Colors of iTerm2: the parts of each color are numbers from 0 to 1. */
function fromIterm(item: Json, name: string): ColorScheme | null {
  const read = (key: string) => {
    const value = item[`${key} Color`];
    if (!isObject(value)) return undefined;
    const parts = ["Red", "Green", "Blue"].map((part) => Number(value[`${part} Component`]) * 255);
    return parts.every(Number.isFinite) ? hex(parts) : undefined;
  };
  return complete(typeof item.Name === "string" ? item.Name : name, ["Background", "Foreground", "Cursor", "Selection"].map(read), Array.from({ length: 16 }, (_, index) => read(`Ansi ${index}`)));
}

/** The property list iTerm2 exports, as the same objects its JSON has. */
function parseItermColors(text: string): Json {
  const colors: Json = {};
  for (const [, key, body] of text.matchAll(/<key>([^<]{1,80})<\/key>\s*<dict>([\s\S]*?)<\/dict>/g)) {
    colors[key] = Object.fromEntries([...body.matchAll(/<key>([^<]{1,80})<\/key>\s*<(?:real|integer)>([^<]{1,40})</g)].map(([, part, value]) => [part, Number(value)]));
  }
  return colors;
}

/** Windows Terminal allows comments and trailing commas in its settings. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string?: string) => string ?? "").replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string?: string) => string ?? ""));
  }
}

/** Reads the color schemes in a file of iTerm2 or Windows Terminal. */
export function importSchemes(text: string, fileName: string): ColorScheme[] {
  const source = text.replace(/^\ufeff/, "");
  let data: unknown;
  try {
    data = /^\s*</.test(source) ? parseItermColors(source) : parseJson(source);
  } catch {
    throw new Error(t("The file is neither JSON nor an iTerm2 color file."));
  }
  const found: ColorScheme[] = [];
  const visit = (value: unknown, depth: number) => {
    if (Array.isArray(value)) value.forEach((item) => visit(item, depth));
    if (!isObject(value)) return;
    const scheme = fromWindowsTerminal(value, fileName) ?? fromIterm(value, fileName);
    if (scheme) found.push({ ...scheme, name: freeName(scheme.name, found) });
    // Settings hold a list of "schemes", and an export of iTerm2 a list of "Profiles".
    else if (depth === 0) [value.schemes, value.Profiles].forEach((list) => visit(list, 1));
  };
  visit(data, 0);
  if (!found.length) throw new Error(t("No complete color scheme was found in the file."));
  return found;
}
