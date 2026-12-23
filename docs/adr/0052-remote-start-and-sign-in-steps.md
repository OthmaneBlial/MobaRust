# ADR 0052: What runs after the sign-in

Status: accepted, December 2026

## Context

The startup command was typed into the login shell. That fails on accounts
without a shell and leaves the shell open when the command ends. Routers, menus
and serial consoles ask questions that no startup command can answer.

## Decision

**Start.** An SSH session chooses what runs: the login shell, only the startup
command, the startup command and then the shell, `su -`, or `sudo -i`.

- The command goes to the server as an SSH `exec` request with a terminal. The
  startup command keeps its review before it runs.
- After a lost connection a command never runs again by itself. A session with
  only a command does not reconnect automatically.
- `su -` and `sudo -i` are fixed texts. The user types the password into the
  terminal. Leaving the root shell goes back to the user's own shell.

**Sign-in steps.** SSH, Telnet and serial sessions can have up to 20 steps:
wait for a text, then send a line.

- A step sends text or names a saved secret. The secret is read natively when
  the session starts and is never given to the interface.
- The steps run in order and only once. Each waits 30 seconds. After that all
  remaining steps are dropped, and the terminal names the one that failed.
  Ctrl+C drops them too.
- A missing secret starts no step at all.
- All steps are shown before their first run and again after every change,
  because an imported session can contain any text.
- Escape sequences are left out before the comparison, and upper and lower case
  do not matter.

## Limits

- The server decides what it prints, so it can ask for the next answer early.
  It gets that answer anyway. Do not use one secret for servers that must not
  know each other's.
- A password written as plain text is stored in the session file. The form says
  so.

## Verification

Unit tests cover order, split output, colors, repeated prompts, missing secrets
and invalid steps. `a_command_runs_instead_of_the_shell_or_before_it` uses a
real OpenSSH server. In the Linux app, steps with a secret from the encrypted
vault opened a root shell, the third step stopped after its time, and the
secret did not appear on screen.
