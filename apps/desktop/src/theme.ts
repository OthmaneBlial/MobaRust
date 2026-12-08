import type { ITheme } from "@xterm/xterm";

export type ColorTheme = "dark" | "light";
export type ThemePreference = ColorTheme | "system";

export const terminalFonts = {
  default: { label: "Default monospace", family: '"JetBrains Mono", "SFMono-Regular", Consolas, monospace' },
  menlo: { label: "Menlo", family: 'Menlo, Monaco, "DejaVu Sans Mono", monospace' },
  consolas: { label: "Consolas", family: 'Consolas, "Cascadia Mono", "Liberation Mono", monospace' },
  monospace: { label: "System monospace", family: "monospace" },
};

export const terminalPaletteLabels = {
  follow: "Follow workspace theme",
  dark: "Dark",
  light: "Light",
  highContrast: "High contrast",
};

export type TerminalAppearance = {
  font: keyof typeof terminalFonts;
  palette: keyof typeof terminalPaletteLabels;
};

export function terminalAppearanceFromPrefs(font: string | null, palette: string | null): TerminalAppearance {
  return {
    font: font && Object.hasOwn(terminalFonts, font) ? font as TerminalAppearance["font"] : "default",
    palette: palette && Object.hasOwn(terminalPaletteLabels, palette) ? palette as TerminalAppearance["palette"] : "follow",
  };
}

export function cachedTheme(): ThemePreference {
  try {
    const value = localStorage.getItem("mobarust-theme");
    return value === "light" || value === "system" ? value : "dark";
  } catch { return "dark"; }
}

export const terminalThemes: Record<ColorTheme | "highContrast", ITheme> = {
  dark: {
    background: "#1d1e20", foreground: "#dddbd4", cursor: "#ee6a2c",
    cursorAccent: "#1d1e20", selectionBackground: "#4a3a30",
    black: "#25272a", red: "#e5534b", green: "#5cba6e", yellow: "#e7b53c",
    blue: "#6a9fe8", magenta: "#c77fd6", cyan: "#4fbfb0", white: "#dddbd4",
    brightBlack: "#7c7f84", brightRed: "#f0756d", brightGreen: "#7dd08d",
    brightYellow: "#f2cb6a", brightBlue: "#8db8f0", brightMagenta: "#d9a0e4",
    brightCyan: "#75d3c6", brightWhite: "#f4f2ec",
  },
  light: {
    background: "#fbfaf7", foreground: "#26272a", cursor: "#c4501a",
    cursorAccent: "#fbfaf7", selectionBackground: "#ecd3c3",
    black: "#26272a", red: "#b8352d", green: "#2b7a3d", yellow: "#8a640a",
    blue: "#2f62b3", magenta: "#8b3fa0", cyan: "#1d746a", white: "#dedcd6",
    brightBlack: "#686b70", brightRed: "#c9463d", brightGreen: "#378a4a",
    brightYellow: "#9a700c", brightBlue: "#3b72c4", brightMagenta: "#9c50b0",
    brightCyan: "#25867a", brightWhite: "#ffffff",
  },
  highContrast: {
    background: "#08090b", foreground: "#ffffff", cursor: "#ffea50",
    cursorAccent: "#08090b", selectionBackground: "#394878",
    black: "#151619", red: "#ff847b", green: "#8cefa6", yellow: "#f7e55c",
    blue: "#89baff", magenta: "#ef9eff", cyan: "#6fece8", white: "#f6f7fa",
    brightBlack: "#a4abba", brightRed: "#ffb2a9", brightGreen: "#b1ffc4",
    brightYellow: "#fff299", brightBlue: "#b3d1ff", brightMagenta: "#ffc4fe",
    brightCyan: "#b7fffb", brightWhite: "#ffffff",
  },
};
