# ADR 0064: The interface in nine languages

Status: accepted, 24 December 2026.

## Context

All text was written in English inside the components. People who work in another language asked for
their own. Text in a wrong or half-finished language is worse than English when it is about a host
key or a password, so a missing text must never pass unnoticed.

## Decision

- The English text is its own key: `t("Save settings")`, and `tn(n, "{n} file", "{n} files")` for a
  text with a number. The code stays readable, English needs no file, and a text that is missing
  falls back to English. Values go into named braces, so a translation can move them.
- `src/locales/<language>.json` holds the others: French, German, Spanish, Brazilian Portuguese,
  Russian, Ukrainian, Simplified Chinese and Arabic. A text with a number has each plural form of
  the language.
- No library. `Intl.PluralRules` knows the plural forms, and `i18n.ts` is 30 lines.
- The language is loaded before the rest of the interface, because many texts are read only once.
  A change in **Settings → General → Language** takes effect at the next start.
- `test/i18n.test.mjs` reads the source with the TypeScript parser. It fails when text in a
  component does not go through `t` or `tn`, when a language misses a text, a plural form or a
  value in braces, and when a file holds a text that nothing uses any more.
- Arabic turns the interface around with logical CSS properties and `dir="rtl"`. Terminals, code,
  addresses and paths keep their own direction.
- Names that the user gave, what a server says, and messages from the native part stay as they are.
  The native part speaks English: its messages are also searched for in reports.

## Consequences

- The settings say that no native speaker has checked the translations. A correction is a change to
  one JSON file.
- A changed English text needs all eight translations in the same change.
- Two meanings of one English word need two different English texts, such as "Broadcast" and
  "Broadcast address".
