# ADR 0040: Write session logs from the terminal output

## Status

Accepted.

## Context

MobaRust could only save what a terminal still held, once, by hand. People who
work on servers want a file of every session. Such a file can hold secrets, can
fill a disk, and must not slow the terminal down.

## Decision

- Logs are off by default. Settings turn them on for every terminal, and a saved
  session can turn its own log on or off and choose its format.
- A log holds terminal output only, never keystrokes. A password typed at a
  prompt without echo is therefore not in it. What a command prints is, and the
  settings page says so.
- Text and HTML logs hold the lines the screen showed. Programs that take over
  the screen, such as vim, are left out. A raw log holds everything the program
  sent, escape codes included.
- One worker thread writes each log. The terminal only copies its output to a
  queue of at most 32 MB; output that does not fit is left out, and the log says
  how much is missing.
- Files and folders are readable by their owner only on macOS and Linux. Names
  come from a template, stay inside the log folder, and avoid the names Windows
  refuses.
- A log goes on in a new part at a chosen size. Part numbers only go up. The
  optional total limit removes the oldest logs, but only those MobaRust listed
  in its own index file, and never one that is open.
- A write failure shows in the status bar and as a message. The terminal keeps
  working without its log.

## Data files

Options of one session live in `SessionOptions`. They and the log settings are
stored only when they differ from the defaults, so files from earlier versions
load as before and stay unchanged. An earlier version does not know the new
fields and refuses a file that uses them.

## Consequences

- `unicode-width` and `chrono` are new direct dependencies, for the width of
  characters on the screen and for local time. Both are MIT or Apache-2.0.
- Killing the application loses the footer of an open log, not its text up to
  the last write.
- Checked in the real application on macOS and in a Linux container. Windows was
  not tested.
