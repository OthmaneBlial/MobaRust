# ADR 0042: Open links from a terminal without trusting them

## Status

Accepted.

## Context

Programs can print a link whose text differs from its address (OSC 8). The text
of a terminal often comes from other computers, so a link may try to look like
another site or start something on this computer. Addresses in plain text were
clickable, but the desktop window ignores requests for new windows, so nothing
opened after the question.

## Decision

- Pointing at a link shows the address it really opens, with its host in bold.
  Addresses are shown in their encoded form, so letters that look alike differ.
- Ctrl+click (Cmd+click on macOS) opens a link. A plain click on an address in
  the text asks first, as before. A plain click on a link of a program does
  nothing, so clicking into full-screen programs stays safe.
- MobaRust asks when the text of a link names another host than the one it opens.
  Hidden characters, wide letters and wrapped lines are resolved first.
- Only `http` and `https` addresses without a user name or password are opened.
  Everything else (`file:`, `javascript:`, `data:`, other programs) is refused in
  the interface and again in Rust.
- Rust starts the opener of the system with the address as one argument. No
  shell is involved, and an address always starts with `http`.

## Consequences

- `ls --hyperlink` prints `file:` links. They show their address and do not open,
  in local terminals too.
- A link whose text is a bare file name, such as `readme.md`, asks once more,
  because that is also a valid host name.
