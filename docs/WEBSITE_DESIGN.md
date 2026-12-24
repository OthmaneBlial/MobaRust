# Website design

The site (`site/`) tells one story: it is 02:47, one of 24 servers has the wrong
setting, and MobaRust finds it. The film, the panel at the top and the README use
the same story. The look is the app's own Instrument Panel (`DESIGN.md`).

- **Color.** Aluminium pages, graphite bands, orange for the main action and the
  download. Lamps carry meaning: green is in the published version, amber comes
  with the next one, grey is missing. Tokens are in `site/styles.css`.
- **Type.** Host Grotesk for everything, JetBrains Mono for commands. Sentence case.
- **Panel.** A small model of 24 servers in plain JavaScript (`site/app.js`). It is
  a game, not the app, and works with the keyboard and with reduced motion.
- **Pictures.** The real interface, connected to disposable test servers, captured
  as pages and drawn again in a browser at the needed size. No mockups.
- **Honesty.** Say what does not work yet, and say when a picture shows something
  newer than the published installer.

| File | Source |
| --- | --- |
| `media/mobarust-film.mp4` | 68 s, 1920×1080, 60 frames a second, rendered with HyperFrames. One ElevenLabs narration take. Music and effects were made for the film. The app is real, its connections are slowed down to be readable, and the Mac, Windows and Linux window frames are drawn. |
| `media/preview.webp` | Silent cut of the film for the README |
| `media/*.webp` | The real interface, cropped |
| `media/og.png` | `og.html` captured at 1200×630 |

Check pages at 1440 and 390 px before publishing. The published copy is the
`MobaRust/` folder of the `OthmaneBlial.github.io` repository.
