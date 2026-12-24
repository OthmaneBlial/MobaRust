import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { asLanguage } from "./languages";
import type { AppSettings, TerminalPreferences } from "./settings-model";
import { useFontFamily } from "./terminal-fonts";
import { lookOf, showLook, terminalAppearanceFromPrefs } from "./theme";
import { readUiPref, writeUiPref } from "./workspace-layout";

function useMediaQuery(query: string): boolean {
  const media = useMemo(() => window.matchMedia(query), [query]);
  return useSyncExternalStore(
    useCallback((notify) => { media.addEventListener("change", notify); return () => media.removeEventListener("change", notify); }, [media]),
    () => media.matches,
  );
}

/** How the interface looks, and the font and colors the user chose for terminals. */
export function useAppearance(theme: AppSettings["general"]["theme"]) {
  const systemDark = useMediaQuery("(prefers-color-scheme: dark)");
  const systemContrast = useMediaQuery("(prefers-contrast: more)");
  const look = useMemo(() => lookOf(theme, systemDark, systemContrast), [theme, systemDark, systemContrast]);
  const [terminalAppearance, setTerminalAppearance] = useState<TerminalPreferences>(() => ({
    ...terminalAppearanceFromPrefs(readUiPref("terminalFont"), readUiPref("terminalPalette")),
    rightClickPaste: readUiPref("rightClickPaste") === "1",
    language: asLanguage(readUiPref("language")),
  }));
  const updateTerminalAppearance = useCallback((appearance: TerminalPreferences) => {
    writeUiPref("terminalFont", appearance.font);
    writeUiPref("terminalPalette", appearance.palette);
    writeUiPref("rightClickPaste", appearance.rightClickPaste ? "1" : "0");
    writeUiPref("language", appearance.language);
    setTerminalAppearance(appearance);
  }, []);
  useEffect(() => {
    showLook(look);
    try { localStorage.setItem("mobarust-theme", theme); } catch { /* Native settings still persist when browser storage is unavailable. */ }
  }, [look, theme]);
  return { look, terminalAppearance, updateTerminalAppearance, terminalFont: useFontFamily(terminalAppearance.font) };
}
