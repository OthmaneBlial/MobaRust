# ADR 0041: Color words in the output without changing it

## Status

Accepted.

## Context

People read logs and device status faster when errors, warnings and addresses
stand out. Most servers print them without color. Users also want their own
patterns, and a badly written pattern must not freeze the application.

## Decision

- The terminal text is never changed. The interface draws a color over cells
  that match, so copies, saved output and session logs keep what the program
  sent.
- Only cells in the default colors are touched. A program that colors its own
  output keeps its look, and so do full-screen programs.
- Matching runs in Rust with the `regex` crate. It needs linear time for every
  pattern, unlike the browser's engine, where one pattern can hang the window.
- Only lines in view are looked at. After each pass the interface waits at least
  80 ms and four times as long as the pass took, so the cost stays bounded
  however fast output arrives.
- There are three built-in sets (generic, Linux system logs, network devices)
  and the user's own rules, one per line. Own rules win. A wrong line is shown
  with its number and settings cannot be saved until it is fixed.
- It is off by default. Settings choose a set for every terminal, a saved session
  can choose another one, and the tab menu turns it on or off for one tab.

## Consequences

- An expression typed in the search bar of a terminal runs in the same engine.
- `regex` becomes a direct dependency. It was already part of the build. MIT or
  Apache-2.0.
- A new line shows without color for a moment while output streams quickly.
- Checked in the real application in a Linux container: 200,000 lines took
  1.5 s with and without colors.
