# ADR 0055: Private copies for your own editor and for dragging out

## Status

Accepted. Extends ADR 0054.

## Context

Users want to change a server file in the editor they know, and to drag files
from the panel into another program. Both need a real file on this computer.
Such a copy holds server data outside the server, and a file from a server must
never run by accident.

## Decision

**One private place.** Copies live in `open-files` in the MobaRust data folder,
which is the portable folder in portable mode. Every copy gets its own folder
with a random name that only the user can open (mode 0700; the profile folder
protects it on Windows). The native side gives out these folders, and commands
accept only paths inside folders of the current run. The files arrive through the
normal copy engine, with the same comparison and safe local names.

**The editor opens text.** The user chooses a program or a simple command. It is
started directly, without a shell. Without a choice MobaRust uses the text
editor of the system. It never asks the system to "open" the file, because that
could run a script or program that came from a server.

**Saving asks first.** MobaRust looks at the copy once a second. When it has
settled and its SHA-256 differs from the version the server has, the user is
asked before the upload. "Every save" switches the question off for one file
until MobaRust closes. Before each upload the size and date on the server are
read again. When they differ from the last known ones, MobaRust says that the
file changed or is gone. The upload replaces the
file in one step and keeps its permissions.

**Nothing is lost.** Closing MobaRust deletes the copies, except one with changes
that never reached the server. The next start names these files and offers their
folder. MobaRust never deletes them by itself.

**Dragging out.** The system can only drag real files, so a drag first copies the
chosen files. If the mouse button is still down when the copy is ready, the drag
of the system starts. Otherwise a message says that the files are ready, and the
next drag starts at once. Files dragged out of a server panel are not uploaded
again when they land on MobaRust; on the panel of this computer they are
downloaded into its folder.

**Dependency.** macOS and Windows use the `drag` crate (MIT or Apache-2.0) for
the native call. Version 2.1 is kept because later ones bring a second GTK.
Linux uses the GTK that Tauri already links.

## Consequences

- A server clock or file system with a time step of one second and a change of
  the same size in that second is not noticed.
- Files with a pending change stay readable in the data folder until the user
  deletes them. Full-disk encryption protects them on a lost computer.
- Only SFTP and SCP servers offer this.
