# Website design

The site (`site/`) shows the real app and answers one question: can a MobaXterm
user switch? It uses the app's own Instrument Panel look (`DESIGN.md`).

- **Color.** Warm paper surfaces, graphite bands, one orange for the main action.
  Green lamps only mean "works". Tokens are in `site/styles.css`.
- **Type.** Archivo for everything, JetBrains Mono for file names and commands.
  Sentence case, weights up to 600, headings without a final period.
- **Pictures.** Native screenshots of the current source, connected to local
  OpenSSH test servers. No mockups.
- **Honesty.** Say what does not work yet, and say when a picture shows something
  newer than the published installer.

| File | Source |
| --- | --- |
| `media/mobarust-film.mp4` | 77 s, 1920×1080. Native captures and motion graphics rendered with HyperFrames, one ElevenLabs narration take. Connecting and typing are slowed for legibility, and the changed-key scene is an illustration. |
| `media/*.webp` | Native macOS window captures, cropped |
| `media/og.png` | `og.html` captured at 1200×630 |

Check pages at 1440 and 390 px before publishing. The published copy is the
`MobaRust/` folder of the `OthmaneBlial.github.io` repository.
