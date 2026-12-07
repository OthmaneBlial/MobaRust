# Migration from MobaXterm

MobaRust will prioritize migration paths that are documented, user-controlled, and based on formats users can legally access.

## Current status

OpenSSH import is shipped for the common, secret-free connection fields. The application currently exposes a typed session model with protocol, host, port, username, tags, folder, startup settings, jump-host references, and forwarding references. Imported profiles are idempotent by protocol/name and never copy passwords or private-key material into the session store.

The desktop session list exposes an import action. It reads the user-selected config through a typed native command, reports unsupported directives and skipped malformed hosts, and keeps `IdentityFile` as a key reference. `ProxyJump` is preserved as a jump-host reference; imported profiles are not presented as reconnectable until config-alias resolution supplies the complete hop descriptors. Quick Connect can already establish an explicit agent-backed jump hop. A valid `ServerAliveInterval` is stored as a bounded native SSH keepalive setting; `0` disables keepalives and invalid values remain visible in the import note without being applied. The native importer bounds the selected config to 1 MiB and refuses non-regular paths before parsing.

## Planned order

1. OpenSSH `~/.ssh/config` — implemented for `Host`, `HostName`, `User`, `Port`, `IdentityFile`, `ProxyJump`, and `ServerAliveInterval` import boundaries. The path must be supplied explicitly; MobaRust never reads it automatically.
2. Publicly documented or user-exported formats from open-source tools such as PuTTY, Remmina, Tabby, electerm, and mRemoteNG.
3. MobaXterm migration (shipped): **Import MobaXterm sessions** in the session list reads a `.mxtsessions` export, a single-session `.moba` file or `MobaXterm.ini`, chosen by the user. Files exported on Windows import the same way on macOS, Linux or Windows: Windows-1252 (ANSI), UTF-8 with or without BOM, and UTF-16 with a BOM are decoded; CRLF line endings and lowercase section names are accepted. After a preview where each row can be added, kept as a duplicate, replace an existing session or be skipped, MobaRust imports SSH and SFTP bookmarks with their name, nested folder, host, port, username (`<default>` becomes empty), login command and SSH gateways (as jump hosts). A private-key path such as `C:\Users\me\.ssh\id_ed25519` becomes `~/.ssh/id_ed25519` when that file exists on this computer; otherwise the SSH agent is kept and the session notes say which file to copy. PuTTY `.ppk` keys get a `puttygen` conversion hint. The bookmark comment is kept in the notes. MobaXterm's known host keys are not imported, so the first connection to an imported host refuses its unknown key; after a group open, **Trust host keys…** shows each observed fingerprint with the sessions it covers, and accepting it (after checking it on the server, for example with `ssh-keygen -lf`) pins it to those sessions. Never imported: passwords (the credential sections are never read), X11, proxy, terminal and font settings. RDP, VNC, Telnet, serial and other bookmarks are listed as skipped. The field layout follows a public community study of the format (MobaXterm 26.3), not vendor documentation; it is tested with synthetic Windows exports, including a real connection to a local OpenSSH server through an imported gateway, not with a file written by MobaXterm itself.

MobaRust lists a bookmark as skipped if it uses an unsupported proxy or its SSH gateway cannot be reconstructed. Review the reason in the import preview. Set up a supported route before recreating that bookmark.

SSH profiles with a blank keepalive interval send a probe every 15 seconds
during silence. Enter `0` to disable probes for a profile. MobaRust preserves
an explicit `ServerAliveInterval 0` during OpenSSH import.

## Back up or restore saved sessions

Use **Export MobaRust sessions** in the session sidebar and save the JSON from
the clipboard. Keep the referenced private keys and vault entries separately.

If MobaRust reports a damaged session file, choose **Restore export** in the
sidebar and paste the saved JSON. MobaRust validates the export first and
shows the path to the preserved original after restoring your sessions. If the
sidebar reports a newer catalog version, open the file in a compatible version
of MobaRust.
