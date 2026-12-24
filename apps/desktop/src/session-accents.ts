import { t } from "./i18n.ts";
import { shortText } from "./workspace-layout.ts";

export const sessionAccentOptions = {
  default: { label: t("Default"), hue: undefined },
  red: { label: t("Red"), hue: "var(--coral)" },
  amber: { label: t("Amber"), hue: "var(--warn)" },
  green: { label: t("Green"), hue: "var(--mint)" },
  blue: { label: t("Blue"), hue: "var(--g1)" },
  violet: { label: t("Violet"), hue: "var(--g2)" },
};

export type SessionAccent = keyof typeof sessionAccentOptions;

export function parseSessionAccents(raw: string | null): Map<string, SessionAccent> {
  let value: unknown;
  try { value = JSON.parse(raw ?? "[]"); } catch { return new Map(); }
  const accents = new Map<string, SessionAccent>();
  if (!Array.isArray(value)) return accents;
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2) continue;
    const [id, accent] = pair;
    if (shortText(id, 128) && typeof accent === "string" && accent !== "default" && Object.hasOwn(sessionAccentOptions, accent)) {
      accents.set(id, accent as SessionAccent);
    }
  }
  return accents;
}
