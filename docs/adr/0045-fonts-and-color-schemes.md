# ADR 0045: Fonts from a folder, color schemes in the settings

## Status

Accepted.

## Context

Terminals had four font names and four palettes. People also want their own font,
even on a computer where they may not install one, their own colors, and different
colors for some servers. Some need more contrast in the whole window.

## Decision

- MobaRust lists the installed fonts whose letters are equally wide. It measures
  the letters, because the fixed-width flag in font files is not reliable.
- It also uses `.ttf` and `.otf` files from a `fonts` folder next to its other
  data, so they travel with a portable copy. Rust reads and checks at most 64 files
  of at most 32 MB and hands their bytes to the interface. The web view still cannot
  read files, and the content security policy did not change.
- A font that is gone stays selected and the default font takes its place, so a
  portable copy keeps its font for the next computer.
- The user's color schemes are in `settings.json`, each with an id. A session holds
  the id of its scheme, so a new name changes nothing. When a scheme is deleted, its
  sessions use the colors of the settings.
- Resetting or importing settings never removes the user's schemes.
- MobaRust reads schemes from iTerm2 (`.itermcolors` and JSON) and Windows Terminal
  (one scheme or the whole settings file). Only colors and names are taken. Rust
  checks them again before they are saved.
- High contrast is a dark and a light theme for the whole window. "System" also
  follows the contrast setting of the computer. Text has a contrast of at least 7:1,
  selected items have an outline, and terminals raise the contrast of colors that
  programs choose to 7:1.

## Consequences

- A MobaRust version without this feature cannot read a settings file that holds the
  user's schemes. The file is not changed while there are none.
- `fontdb` (MIT) finds the fonts and `ttf-parser` (MIT or Apache-2.0) measures them.
  Neither parses fonts in unsafe code. The web engine then parses the chosen file
  again, as it does for installed fonts.
