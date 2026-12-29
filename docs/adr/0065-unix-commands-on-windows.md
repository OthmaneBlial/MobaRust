# ADR 0065: Unix commands for Windows come from BusyBox

Status: accepted, 29 December 2026. Extends
[ADR 0035](0035-explicit-local-shell-targets.md).

## Context

A plain Windows has no `ls`, `grep`, `sed` or `awk`. WSL, Git Bash, MSYS2 and Cygwin bring them, but
MobaRust can only offer those that the user installed.

MobaXterm brings its own. Its release notes name BusyBox (2014, 2017) and Toybox (2015, 2023) for the
basic commands: one program that answers to many names. Today an optional add-on of 13.7 MB holds
`MobaBox.exe` and `toybox.exe`, beside Bash, `vim`, `ssh` and `rsync` on the library of Cygwin.

The roadmap named [Coreutils for Windows](https://learn.microsoft.com/windows/core-utils/overview)
from Microsoft as the base. Version 2026.9.3 does not fit into a Unix shell:

- Its programs expand `*`, `?` and `[ ]` themselves. cmd needs that, but a Unix shell has already
  done it. Behind the shell of BusyBox, tried with Wine, `rm 'file[1].txt'` deleted `file1.txt`.
  `find . -name '*.log'` stopped with an error when two names matched, and left out the subfolders
  when one did. The same was reported for PowerShell
  ([microsoft/coreutils#122](https://github.com/microsoft/coreutils/issues/122)).
- `sort` without options is the one of DOS, unless the registry of the computer says otherwise.
- It has no shell, `sed`, `awk` or `less`, so a second program would be needed anyway.

## Decision

- **[BusyBox for Windows](https://frippery.org/busybox/)**, release FRP-6354, is the whole set: a
  shell with `ls`, `grep`, `sed`, `awk`, `less`, `vi` and about 170 more commands in one file of
  0.7 MB. It needs no administrator, no installation and no Cygwin.
- **One click.** **Unix commands** is in the list of terminals with the size of its download. The
  first click gets the file from the site of its author and then opens the terminal. Without that
  click nothing is downloaded.
- **Only known files run.** MobaRust knows the size and the SHA-256 of each release it can use. Any
  other file is thrown away, and a program that somebody changed later counts as missing. A new
  program has to start once before it replaces an older one.
- **One folder.** The program, its names for other shells and the history of its shell are in
  `unix-commands` in the data folder. **Settings → Terminal** removes that folder and nothing is
  left. The registry, the `PATH` of Windows and the home folder are never touched.
- **Only terminals of MobaRust find the commands.** Those with cmd, PowerShell and other shells of
  Windows get them at the end of their `PATH`, so every program that is already there wins. Left out
  are names that Windows has too (`find`, `sort`, `date`), that other tools look for and mean
  something else (`sh`, `make`, `link`, `patch`, `xxd`), that change rights or open ports (`su`, `nc`,
  `httpd`), and rare ones (`factor`, `tsort`, `rpm`). Git Bash, MSYS2, Cygwin and WSL have their own
  commands and get nothing.
- **Two exceptions in the Unix terminal.** `ping` is the one of Windows, because the one of BusyBox
  can need an administrator. `su` is off, because it opens a window that MobaRust can neither show nor
  close.
- **Newer releases come with MobaRust.** The settings then offer **Update**. The older program runs
  until the user wants the new one.

What BusyBox does not have:

| Part | Decision |
| --- | --- |
| `rsync` | Left out. No build for Windows without Cygwin is complete yet. MobaRust copies whole folders itself, and WSL and MSYS2 have `rsync` |
| Bash, packages | Left out. The free set of that kind is MSYS2, with 13,900 files and `pacman`. MobaRust offers it where it is installed |

## Consequences

- The set of Microsoft has the MIT license, a signature of Microsoft and its programs on GitHub.
  BusyBox for Windows has the GPL 2.0, no signature that Windows knows, one main author and one
  website for its programs. Smart App Control can block it, as it can block MobaRust itself.
- MobaRust does not contain it. It is a separate program with its own license and a link to its
  source, in the [notices](../../NOTICE). Whoever puts a copy on another server has to offer the
  source there too.
- Its author deletes a release about three years later. After that, this version of MobaRust can no
  longer download it and says so. Sets that are installed keep working.
- In cmd and PowerShell, BusyBox expands `*` and `?` even inside quotes. In the Unix terminal, quotes
  work as on Unix.
- PowerShell keeps its own `ls`, `cat`, `cp` and about ten more, because its aliases come before
  programs. `ls.exe` runs the one of BusyBox there.
- It needs Windows 10 version 1903 or Windows Server 2022. An older Windows refuses the first start,
  and MobaRust says why.
- The names are links to one file. A stick with exFAT has no links, so only the Unix terminal has the
  commands there. A copy of the data folder has a file for each name, about 70 MB together.
- The history of the Unix terminal is a file, while the list of MobaRust is only in memory. The file
  can hold a password that somebody typed. It is removed with the set.
- Windows does not delete a program that runs. **Update** and **Remove** therefore ask to close the
  terminals that use it.
- Uninstalling MobaRust keeps the data folder and the set in it, unless its box for application data
  is ticked.
- The download uses a proxy that is entered in Windows, but not one from a script.
