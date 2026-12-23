# ADR 0054: File copies, servers without SFTP and the two-panel file manager

## Status

Accepted. Extends ADR 0008 and ADR 0018, and replaces the parts of ADR 0014
that limited SCP to single files and required SFTP to finish an SCP upload.

## Context

Copies worked for one file or one folder at a time, with one question per file.
A finished copy was only compared by size. A server without SFTP could not be
browsed. The file panel did not know where the terminal was.

## Decision

**One copy engine.** `file_copy.rs` runs downloads and uploads of any number of
files and folders as one transfer. It reaches the server through `RemoteFiles`,
which hides whether the server speaks SFTP or only offers a shell and `scp`.
Each file goes to a private temporary name, is compared and then put in place.
One file that fails does not stop the others; the transfer ends as failed and
names the first problem.

**Names in use.** The user chooses once for each copy: replace, skip, keep both,
or replace older files only. The settings can answer this for good. When
nothing is in the way at the start, the copy uses "refuse", so a file that
appears meanwhile is never replaced silently.

**Comparison.** After a copy the server calculates SHA-256 of the bytes it holds
with `sha256sum` or `shasum`, and MobaRust compares it with what went over the
line. Only the first *n* bytes that were copied count, so a log file that grows
still compares. A difference removes the temporary file. Without such a program
the size is compared, and the transfer list says "size checked only". The
comparison can be switched off.

**Date and permissions.** A new file gets the date and permissions of its
original. A replaced file keeps its own permissions. The transfer list says so
when a server or disk does not allow this.

**Servers without SFTP.** When a server refuses SFTP, fixed scripts list, rename
and delete, and `scp` carries the contents. The scripts are constant. File names
are quoted for the shell and never become program text. Names that contain a
line break are left out. The panel says that SCP is used. MobaRust no longer
sends `scp -O`: old devices do not know it, and OpenSSH servers accept the old
protocol without it.

**Deletion.** The interface sends what the user saw: kind, size and time.
MobaRust reads each entry again and keeps one that changed. A folder is deleted
with its contents after one confirmation that says so. Links are removed
themselves and never followed.

**This computer.** The left panel lists folders of this computer through native
commands. They list, create a folder and rename without replacing. There is no
delete: the file manager of the system has a trash, and MobaRust does not.

**The folder of the terminal.** The file panel follows `cd`. A shell that sends
OSC 7 is believed when the host in it is the name the server gives itself.
Otherwise MobaRust asks after Enter: a fixed command finds the program in front
of the terminal through `/proc` and reads its folder. When that program is
`ssh`, a container tool, `tmux`, `screen` or `sudo`, the terminal is somewhere
else and the panel stays. The panel moves only when the folder of the terminal
changed, so the user can look elsewhere.

**Opening by itself.** The panel can open with every session, never, or as the
user left it; a session can differ from the settings. A change that the user did
not make in that tab waits until a full-screen program ends, so its terminal is
never resized under it.

## Consequences

- The comparison reads each file once more on the server.
- With two terminals on one connection only OSC 7 tells their folders apart.
- Following without OSC 7 works on Linux servers only.
- The web interface can read folder listings of this computer. It could already
  choose any path for a copy, and the content security policy allows no foreign
  script. File contents still never reach the interface through this path.
- Date and permissions of folders are not copied.
