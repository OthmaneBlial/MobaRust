# ADR 0043: Let programs copy, never read

## Status

Accepted.

## Context

Programs such as vim and tmux can ask a terminal to put text on the clipboard,
or to send the clipboard back (OSC 52). That is handy on a server, where they
have no other way. It also lets any program whose output reaches the terminal
replace the clipboard, or read passwords from it.

## Decision

- It is off by default. One setting turns it on for all terminals.
- Reading is not implemented. A request gets no answer, whatever the setting is.
- A copy is accepted only within 5 seconds after the user typed or clicked in the
  same terminal. Moving the mouse does not count, and neither does typing in
  another terminal, with broadcast on too.
- One copy holds at most 1 MB of valid UTF-8 text. When copies arrive faster than
  the system takes them, only the newest is kept.
- MobaRust says so when it refuses a copy because of its size or its time.
- The main window decides, also for terminals in their own window. Rust then
  writes the text, because web views only do that right after a click. Linux uses
  GTK, which is part of the application already. macOS and Windows use the
  `arboard` crate (MIT or Apache-2.0) without its image support.

## Consequences

- A program can still replace the clipboard right after the user typed in its
  terminal, once the setting is on. The paste check shows several lines and hidden
  characters before they are sent.
- `arboard` adds `clipboard-win` and `error-code` (BSL-1.0) on Windows.
