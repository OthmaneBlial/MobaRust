# ADR 0060: Mosh through the installed client

Status: accepted, 24 December 2026

## Context

Mosh keeps a terminal alive when the network changes. Its protocol has one implementation
that everybody uses, under the GPL. MobaRust has the Apache 2.0 license and must not contain it.

The usual `mosh` program is a script that runs `ssh`. It would not know the saved host keys,
the vault, the questions of MobaRust or its old-device switches.

## Decision

- Mosh is a choice of an SSH session, off by default: **Use Mosh for the terminal**.
- MobaRust signs in with its own SSH connection, so host keys, passwords and one-time codes
  work as always. There it starts `mosh-server`, reads its port and key, and closes SSH.
- The `mosh-client` of this computer then runs in a local terminal. MobaRust ships neither
  program and says what to install when one is missing.
- The key goes to the client through its environment, the only way Mosh offers. It is never
  on a command line, in a log, in a file or in the interface.
- The client gets the address that the SSH connection really used.
- A session with a proxy or jump host is refused before the sign-in, as Mosh needs a direct
  way over UDP.

## Consequences

- Files, tunnels, monitoring, X11, agent forwarding and sign-in steps need a tab without
  Mosh. The editor says so.
- The client shows a lost network itself, in the first line of the terminal.
- Programs of the same user can read the environment of the client, as with Mosh itself.
- There is no Mosh for Windows outside WSL, so the choice ends with a message there.
