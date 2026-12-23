# Shell integration

A shell can tell MobaRust where each prompt and each command begins. You then get:

- **Previous / next prompt**: `Cmd+Up` and `Cmd+Down` on macOS, `Ctrl+Up` and
  `Ctrl+Down` on Windows and Linux.
- A **red mark** beside the prompt of a command that failed. Point at it to see
  the exit code.
- **Copy last command output** in the terminal menu and in the command palette.

It works in local terminals and on servers. Add the lines for your shell on the
computer where that shell runs, then open a new terminal. Other terminals ignore
these codes or use them the same way.

## Bash

Bash 4.4 or newer. Add this at the end of `~/.bashrc`:

```bash
_mark_prompt() { local code=$?; printf '\e]133;D;%s\a\e]133;A\a' "$code"; return "$code"; }
PROMPT_COMMAND="_mark_prompt${PROMPT_COMMAND:+;$PROMPT_COMMAND}"
PS0="$PS0"'\e]133;C\a'
```

## Zsh

Add this at the end of `~/.zshrc`:

```zsh
autoload -Uz add-zsh-hook
_mark_prompt() { print -Pn '\e]133;D;%?\a\e]133;A\a'; }
_mark_output() { print -n '\e]133;C\a'; }
add-zsh-hook precmd _mark_prompt
add-zsh-hook preexec _mark_output
```

## Fish

Fish 4 does this without any setup. For fish 3, add this to
`~/.config/fish/config.fish`:

```fish
function _mark_prompt --on-event fish_prompt; printf '\e]133;A\a'; end
function _mark_output --on-event fish_preexec; printf '\e]133;C\a'; end
function _mark_end --on-event fish_postexec; printf '\e]133;D;%s\a' $status; end
```

## Good to know

- Commands inside full-screen programs and inside `tmux` or `screen` are not
  marked. Those programs draw their own screen.
- "Copy last command output" copies what is still in the scrollback. If the
  command cleared the screen, it copies from the top of the screen.
- MobaRust uses these codes only for the features above. A server that sends
  wrong ones can misplace a mark and nothing more.

## Folder of the terminal

The file panel follows `cd`. On Linux servers this works without any setup. For
other servers, or with two terminals on one connection, let the shell report its
folder (OSC 7). fish does it by itself. For Bash and Zsh add:

```bash
_report_folder() { printf '\e]7;file://%s%s\e\\' "$(uname -n)" "${PWD// /%20}"; }
# Bash
PROMPT_COMMAND="_report_folder${PROMPT_COMMAND:+; $PROMPT_COMMAND}"
# Zsh
precmd_functions+=(_report_folder)
```

MobaRust ignores a report from another host, for example after a second `ssh`.
