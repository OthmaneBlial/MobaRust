/// <reference types="vite/client" />
import { setTexts, type Texts } from "./i18n.ts";
import { readUiPref } from "./ui-prefs";

/** Each language by its own name. */
export const LANGUAGES = {
  en: "English",
  fr: "Français",
  de: "Deutsch",
  es: "Español",
  "pt-BR": "Português (Brasil)",
  ru: "Русский",
  uk: "Українська",
  "zh-CN": "简体中文",
  ar: "العربية",
};

export type Language = keyof typeof LANGUAGES;
export const LANGUAGE_PREF = "language";

export const asLanguage = (value: string | null): Language => value !== null && Object.hasOwn(LANGUAGES, value) ? value as Language : "en";

export const savedLanguage = () => asLanguage(readUiPref(LANGUAGE_PREF));

/** The language on the screen. A newly saved one shows only after a restart. */
export const shownLanguage = () => asLanguage(document.documentElement.lang);

const files = import.meta.glob<Texts>("./locales/*.json", { import: "default" });

/** Before the rest of the interface is loaded, because many texts are read only once. */
export async function startLanguage() {
  const language = savedLanguage();
  document.documentElement.lang = language;
  if (language === "en") return;
  setTexts(language, await files[`./locales/${language}.json`]());
}
