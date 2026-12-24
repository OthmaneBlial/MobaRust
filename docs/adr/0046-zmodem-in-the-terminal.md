# ADR 0046: ZMODEM transfers in the terminal

## Status

Accepted.

## Context

`sz` and `rz` move files through a terminal that is already open. They help where
there is no SFTP: over Telnet, on a serial console, or behind another login. The
bytes come from a server that may be hostile, and they share one line with the
keyboard and the shell.

## Decision

- Rust reads the output of SSH, Telnet and serial sessions before the terminal gets
  it. Only a complete hexadecimal greeting with a correct checksum counts. All other
  output passes unchanged.
- **Nothing starts without an answer.** A bar above the terminal asks. The user saves
  in the default folder, picks another one, chooses files to send, or refuses.
  Ctrl+C in the terminal refuses or cancels as well. The question goes away when the
  server goes on without an answer.
- The server gives only a name. MobaRust drops every folder from it, replaces control
  and direction characters, does not let it start with a dot, and applies the Windows
  rules on every system. A taken name gets a number, as in `report (1).txt`. No file
  is ever replaced.
- A file arrives in a hidden temporary file and gets its name when it is complete.
  Cancelling, an error or a closed session removes it.
- While files move, the terminal refuses other typing. It would damage the transfer.
- **File contents never act as keys.** If `rz` dies, its shell reads what is still
  under way. MobaRust therefore escapes every control character that it sends except
  NUL, so that a file full of commands has no Enter in it.
- After a cancel MobaRust waits until the rest of the file has passed, so that it does
  not fill the terminal. Behind file contents only the last line is shown.
- A slow terminal line decides how much is sent before the server must confirm it.
  Received data waits in a bounded queue, and a full queue stops reading.
- Telnet servers are asked to escape control characters, because Telnet changes some.

The `zmodem2` crate (MIT or Apache-2.0, no unsafe code) does the protocol. It has no
file or network access. Files, names, limits and the way to the session are ours.

## Limits

- Blocks of at most 1 KB, so `sz -8` ends with an explanation.
- Files under 4 GB, and 16 files at once when sending.
- If `rz` is killed on the server in the middle of a large file, its shell can stay busy
  for minutes with the rest as one long line. Nothing of it runs. Close the tab.
- An interrupted transfer starts again from the beginning.
- Local terminals have no ZMODEM. Their files are on this computer already.
- **No XMODEM and YMODEM.** None of the crates that we read was good enough: one never
  sends a refused block again and ignores a cancel, one has had no maintenance since
  2021, and a well-made one is too new. They also have no greeting to detect. We will
  look again when a crate has a record.

## Found on the way

- Serial sessions lost output when a key arrived during a read, and a long paste could
  fail. They now have one handle for each direction.
- Telnet kept the filler byte after a carriage return, and showed half of a data mark
  that servers send as urgent data.

## Verification

Tests cover greetings cut at every place, names, taken names, cancels from both sides
and a new shell after a lost one. The real `sz` and `rz` of Ubuntu 24.04 were used over SSH, over an
SSH link with 240 ms of delay, over Telnet with a real `telnetd`, and over a pair of
pseudo-terminals as a serial line. The files held every byte value. Killing `rz` in
the middle of a file made of commands ran none of them. No physical serial device was
used, and Windows was not tested.
