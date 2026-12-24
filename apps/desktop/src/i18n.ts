/** The texts of one language, by their English text. A text with a number has one form for each plural of the language. */
export type Texts = Record<string, string | Partial<Record<Intl.LDMLPluralRule, string>>>;
type Values = Record<string, string | number | undefined | null>;

let texts: Texts = {};
let rules = new Intl.PluralRules("en");

/** Before the interface is loaded: many texts are read only once. */
export function setTexts(language: string, table: Texts) {
  texts = table;
  rules = new Intl.PluralRules(language);
}

/** Whether the interface runs from right to left. Terminals never do. */
export const rightToLeft = () => document.documentElement.dir === "rtl";

const fill = (text: string, values?: Values) => values ? text.replace(/\{(\w+)\}/g, (all, name: string) => name in values ? String(values[name] ?? "") : all) : text;

/** The text in the chosen language, or the English one. */
export function t(text: string, values?: Values): string {
  const known = Object.hasOwn(texts, text) ? texts[text] : text;
  return fill(typeof known === "string" ? known : text, values);
}

/** The same for a text with a number, which is `{n}` in it. */
export function tn(n: number, one: string, other: string, values?: Values): string {
  const known = Object.hasOwn(texts, other) ? texts[other] : undefined;
  const form = typeof known === "object" ? known[rules.select(n)] ?? known.other : undefined;
  return fill(form ?? (n === 1 ? one : other), { n: n.toLocaleString(), ...values });
}
