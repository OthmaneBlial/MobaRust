# ADR 0059: AI tools through a local MCP server

Status: accepted, 24 December 2026

## Context

Coding agents such as Claude Code run commands on servers through the `ssh` program and
the keys of the user. They then have every server the user has, and nobody sees a command
before it runs. MobaRust already holds the servers, their host keys and the secrets. It
can offer a narrower way: one server, for a limited time, with each command shown first.

An agent can be led by text it reads, such as a web page or a log file. Its requests must
be treated like those of a stranger, also when the user trusts the program.

## Decision

- `mobarust mcp --client <id>` speaks the Model Context Protocol on standard input and
  output. It holds no session and no secret, and passes each call to the running app.
  Protocol 2026-07-28 and the older versions with a handshake both work. The protocol is
  small enough to write by hand, so there is no new library for it.
- The way to the app is a Unix socket with rights for this user only, or a named pipe on
  Windows that refuses other computers. On Unix the app also checks the user of the
  caller. There is no network port.
- The feature is **off by default**. While it is off, the socket does not exist.
- Each tool is added by name and gets a random id. Its first call shows what the program
  calls itself, and the user accepts or removes it. The id is an address, not a secret:
  another program of the same user can read it.
- A tool reaches nothing until the user **allows a server** for 15 minutes to 8 hours. The
  permission is bound to the address, user, proxy, jump hosts and every host key. It is
  kept in memory only and ends with the app.
- **Only servers with an environment can be allowed**, and never a guarded one or one
  whose name contains "prod". A server without an environment counts as unknown. The
  native part checks this when a server is allowed, when a command is asked for and again
  when it is approved.
- **The user approves each command**. The question shows the tool, the server, its address
  and the exact text. It never takes the keyboard, its button works only after a short
  delay, and Enter does not press it. A command with invisible or control characters is
  refused, because the user would not see what runs. A question ends after five minutes.
- Each approved command uses its own connection without a terminal. Whatever would need a
  question fails, a new or changed host key included.
- The answer leaves out control characters, private keys, the secrets used for this
  sign-in and those of an unlocked portable vault. A tool gets up to 64 KB for each of
  output and errors.
- Each question, answer and result is a line in `agents.jsonl`. A line holds the hash of
  the line before it, so a changed or missing line shows. A command that cannot be
  written down does not run. The file holds the command, without private keys, and never
  the output.
- Importing settings never adds a tool or turns the feature on, and an export leaves the
  tools out.

## Consequences

- The app must run. Closing it withdraws all questions and permissions.
- There are no standing rules such as "always allow `ls`". They are easy to get wrong in a
  shell, and one approved command can already do much.
- A secret that MobaRust does not know, such as a password in a file on the server, is not
  recognized in an output. A known one that was changed first, for example with base64, is
  not either.
- Someone who can write files as this user can write a whole new history. The hashes are
  against silent edits, not against that.
- The user can still approve a harmful command. The question makes it visible, no more.
