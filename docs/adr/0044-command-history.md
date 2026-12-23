# ADR 0044: Read the command history from the screen

## Status

Accepted.

## Context

A list of the commands typed in all tabs saves retyping. Keeping what the user
types would also keep passwords, because MobaRust cannot know when a program on a
server hides its input. It would also miss completion and recalled commands.

## Decision

- The keys only say where a line begins and when Enter was pressed. The command
  is read from the terminal once its line ends. Hidden input is never on the
  screen, so it cannot get into the list.
- When nothing was shown before Enter, a slow server may still send the echo. The
  text then counts only if it is exactly what was typed.
- A line counts as a command only after a prompt. A prompt that ends in a colon or
  a question mark asks for an answer, so what follows is left out, shown or not.
- Commands that begin with a space, full-screen programs and macros are left out.
- The list holds 500 commands in memory. It is never written to a file, and it is
  gone when MobaRust quits. Turning it off also empties it.
- Choosing a command pastes it with the usual checks. The user runs it.

## Consequences

- A secret typed as part of a visible command is in the list, as it is in the
  history of the shell. Each command can be removed on its own.
- A command that spans several prompts appears as several entries.
- Text typed before the prompt appears may be missing from the list.
