import type { CSSProperties } from "react";
import type { ITheme } from "@xterm/xterm";
import { builtInSchemes, isDark, schemeById, schemeTheme, type OwnColorScheme } from "./color-schemes.ts";
import { t } from "./i18n.ts";

export type ColorTheme = "dark" | "light";
export const themeLabels = {
  dark: t("Dark"),
  light: t("Light"),
  highContrastDark: t("High contrast, dark"),
  highContrastLight: t("High contrast, light"),
  system: t("System"),
};
export type ThemePreference = keyof typeof themeLabels;
/** What the interface looks like now. */
export type Look = { colorTheme: ColorTheme; highContrast: boolean };

export function lookOf(theme: ThemePreference, systemDark: boolean, systemContrast: boolean): Look {
  if (theme === "system") return { colorTheme: systemDark ? "dark" : "light", highContrast: systemContrast };
  return { colorTheme: theme === "light" || theme === "highContrastLight" ? "light" : "dark", highContrast: theme.startsWith("highContrast") };
}

/** The other of light and dark, with the same contrast. */
export function oppositeTheme({ colorTheme, highContrast }: Look): ThemePreference {
  if (highContrast) return colorTheme === "dark" ? "highContrastLight" : "highContrastDark";
  return colorTheme === "dark" ? "light" : "dark";
}

export const lookClass = ({ colorTheme, highContrast }: Look) => `theme-${colorTheme}${highContrast ? " high-contrast" : ""}`;

/** Dialogs outside the window's main element need the look too. */
export function showLook({ colorTheme, highContrast }: Look): void {
  document.documentElement.dataset.theme = colorTheme;
  document.documentElement.dataset.contrast = highContrast ? "more" : "normal";
  document.documentElement.style.colorScheme = colorTheme;
}

export type TerminalAppearance = {
  /** One of `terminalFonts`, or `installed:` or `folder:` and the name of a font. */
  font: string;
  /** "follow", or the id of a color scheme. */
  palette: string;
};

export const terminalFonts: Record<string, { label: string; family: string }> = {
  default: { label: t("Default monospace"), family: "\"JetBrains Mono\", \"SFMono-Regular\", Consolas, monospace" },
  menlo: { label: "Menlo", family: "Menlo, Monaco, \"DejaVu Sans Mono\", monospace" },
  consolas: { label: "Consolas", family: "Consolas, \"Cascadia Mono\", \"Liberation Mono\", monospace" },
  monospace: { label: t("System monospace"), family: "monospace" },
};

export function terminalAppearanceFromPrefs(font: string | null, palette: string | null): TerminalAppearance {
  return {
    font: font && (Object.hasOwn(terminalFonts, font) || /^(?:installed|folder):\P{Cc}{1,200}$/u.test(font)) ? font : "default",
    palette: palette && (Object.hasOwn(builtInSchemes, palette) || /^my:[\w-]{1,80}$/.test(palette)) ? palette : "follow",
  };
}

/** The colors of a terminal: its own choice, then the one in the settings, then the look of the interface. */
export function terminalTheme(ids: Array<string | null | undefined>, { colorTheme, highContrast }: Look, own: OwnColorScheme[] | undefined): ITheme {
  const chosen = ids.map((id) => schemeById(id, own)).find((scheme) => scheme !== undefined);
  return schemeTheme(chosen ?? builtInSchemes[highContrast ? colorTheme === "dark" ? "highContrast" : "highContrastLight" : colorTheme]);
}

export function cachedTheme(): ThemePreference {
  try {
    const value = localStorage.getItem("mobarust-theme");
    return value !== null && Object.hasOwn(themeLabels, value) ? value as ThemePreference : "dark";
  } catch { return "dark"; }
}

/** For the element around a terminal. Its scrollbar follows the terminal, which can be dark in a light window. */
export const terminalPaneStyle = ({ background = "#000000", foreground }: ITheme) => ({ backgroundColor: background, "--terminal-background": background, "--terminal-text": foreground, "--terminal-scheme": isDark(background) ? "dark" : "light" }) as CSSProperties;
