/// <reference types="vite/client" />
import { setTexts, type Texts } from "./i18n.ts";

/** Each language by its own name. Only English was written by the project; nobody has checked the others yet. */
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

export const asLanguage = (value: string | null): Language => value !== null && Object.hasOwn(LANGUAGES, value) ? value as Language : "en";

const files = import.meta.glob<Texts>("./locales/*.json", { import: "default" });

/** Before the rest of the interface is loaded, because many texts are read only once. */
export async function startLanguage(language: Language) {
  document.documentElement.lang = language;
  document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  if (language !== "en") setTexts(language, await files[`./locales/${language}.json`]());
}
