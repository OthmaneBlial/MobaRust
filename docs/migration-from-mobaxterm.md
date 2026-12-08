# Migration from MobaXterm

MobaRust will prioritize migration paths that are documented, user-controlled, and based on formats users can legally access.

## Current status

OpenSSH import is shipped for the common, secret-free connection fields. The application currently exposes a typed session model with protocol, host, port, username, tags, folder, startup settings, jump-host references, and forwarding references. Imported profiles are idempotent by protocol/name and never copy passwords or private-key material into the session store.

The desktop session list exposes an import action. It reads the user-selected config through a typed native command, reports unsupported directives and skipped malformed hosts, and keeps `IdentityFile` as a key reference. `ProxyJump` is preserved as a jump-host reference; imported profiles are not presented as reconnectable until config-alias resolution supplies the complete hop descriptors. Quick Connect can already establish an explicit agent-backed jump hop. A valid `ServerAliveInterval` is stored as a bounded native SSH keepalive setting; `0` disables keepalives and invalid values remain visible in the import note without being applied. The native importer bounds the selected config to 1 MiB and refuses non-regular paths before parsing.

## Planned order

1. OpenSSH `~/.ssh/config` — implemented for `Host`, `HostName`, `User`, `Port`, `IdentityFile`, `ProxyJump`, and `ServerAliveInterval` import boundaries. The path must be supplied explicitly; MobaRust never reads it automatically.
2. Publicly documented or user-exported formats from open-source tools such as PuTTY, Remmina, Tabby, electerm, and mRemoteNG.
3. **MobaXterm.** In the sidebar choose **Import MobaXterm sessions** and open your `.mxtsessions` export, a single-session `.moba` file or `MobaXterm.ini`. The preview lets you add, replace, keep both or skip duplicates. The importer accepts Windows-1252, UTF-8 with or without a BOM, and UTF-16 with a BOM. It also recognizes CRLF line endings and lowercase section names.

   - SSH and SFTP keep names, folders, host, port, username, login command, SSH gateways and comments where the bookmark supplies them. A Windows key path maps to the matching file name under `~/.ssh`, including PuTTY `.ppk` files. If the file is absent, the profile uses the SSH agent and its notes identify the file to copy.
   - Direct Telnet keeps the endpoint and stays labelled unencrypted. Basic serial bookmarks keep the device name and speed. They use 8 data bits, no parity, 1 stop bit and no flow control. Check the local device path before connecting. The importer skips serial layouts whose settings it cannot verify. [Telnet export converter](https://gist.github.com/findix/0625591aa6d3452d2d5ea124de34d97c) · [Serial field reference](https://github.com/chardonnay/korTTY/blob/40deebb67306c3efcf6eb7981d6b0588e1a1a4d3/src/main/java/de/kortty/persistence/importer/MobaXTermImporter.java)
   - Review the SSH fingerprint through the first-connection prompt or **Trust host keys…** after opening a group. Check it against a trusted server fingerprint before accepting. Add any needed login secrets through MobaRust's vault. Imported data excludes passwords, trust records, X11 options and terminal preferences.
   - Direct RDP and VNC bookmarks keep the endpoint. RDP also keeps a supported resolution and color depth, plus the username and domain. Select a vault credential for RDP before connecting. Both protocols are experimental and clipboard sharing starts off. Bookmarks that require unsupported gateways, authentication modes or VNC security options show a reason in the preview.
   - The SSH, RDP and VNC field layouts follow the community format study. Verification used synthetic exports, including a real connection through a local OpenSSH gateway. [MobaXterm 26.3 file format study](https://gist.github.com/Ruzgfpegk/ab597838e4abbe8de30d7224afd062ea)

MobaRust lists a bookmark as skipped if it uses an unsupported proxy or its SSH gateway cannot be reconstructed. Review the reason in the import preview. Set up a supported route before recreating that bookmark.

For an Ed25519 or ECDSA PuTTY key, choose the `.ppk` file as the **Private
key** in a saved profile or Quick Connect. Both PPK v2 and v3 are supported.
For an encrypted file, store its passphrase in MobaRust's vault and select
it in the SSH profile. If the importer reports that a key exceeds its
resource limit, use PuTTYgen to export it as an OpenSSH key. [PPK decoder
details](../vendor/ssh-key/MOBARUST_PATCH.md)

SSH profiles with a blank keepalive interval send a probe every 15 seconds
during silence. Enter `0` to disable probes for a profile. MobaRust preserves
an explicit `ServerAliveInterval 0` during OpenSSH import.

## Forward an X11 application over SSH

Start an X server on your computer. On macOS, XQuartz provides one. Enable
**SSH X11 forwarding** in **Quick Connect**, then enter the address where
your X server listens. Use a numeric loopback address like
`tcp://127.0.0.1:6000` on any platform, or an absolute `unix://` socket path
on macOS and Linux. Use the actual address reported by your X server.
[XQuartz](https://www.xquartz.org/) · [X.Org transports](https://www.x.org/guide/communication/)

The terminal shows the local connection error when a forwarded application
cannot reach the display. Start the server or correct the display address
before reconnecting.

## Back up or restore saved sessions

Use **Export MobaRust sessions** in the session sidebar and save the JSON from
the clipboard. Keep the referenced private keys and vault entries separately.

If MobaRust reports a damaged session file, choose **Restore export** in the
sidebar and paste the saved JSON. MobaRust validates the export first and
shows the path to the preserved original after restoring your sessions. If the
sidebar reports a newer catalog version, open the file in a compatible version
of MobaRust.
