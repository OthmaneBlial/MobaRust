# ADR 0062: Remote desktops in tabs

Status: accepted, 24 December 2026. Replaces the deferral in
[ADR 0028](0028-ironrdp-candidate-engine-experiment.md).

## Context

ADR 0028 kept the RDP helper out of the installers for three reasons: the open advisory
`RUSTSEC-2023-0071` in its `rsa` release candidate, a second version of `aes-gcm` next to the
one of the vault, and a TLS crate that checked no certificate. The VNC helper shipped, but it
sent the password in readable form and had no way to trust a certificate.

- `rsa` 0.10.0 closes the advisory, and `aes-gcm` is a final release. No finding is ignored.
- The TLS connection can now be given to the RDP library already open, so the check is ours.

## Decision

- Both helpers ship. Each protocol keeps its own process and lock file, so a fault in a
  picture decoder cannot reach the terminals, the vault or its crypto.
- The certificate is checked with the trust of the system before a password is sent. An
  unknown one stops the connection. The user compares the SHA-256 fingerprint and trusts
  exactly this certificate, which is saved with the session. Another one stops the connection
  until the session editor forgets the old one.
- RDP always uses TLS, with Network Level Authentication where the server has it. VNC tries
  VeNCrypt with a certificate first. Encryption without a certificate is refused, because
  nobody could tell the server from a false one. A VNC server without encryption needs a yes
  for this connection, unless it is reached through an SSH session.
- Passwords come from the vault or a question, and go to the helper over its private pipe.
  They are never in the command line, in a file or in the log.
- **Open it through** a saved SSH session asks that session for one forward to this host.
  It listens on this computer only and ends with the tab. The certificate is still checked
  against the real name of the desktop.
- **View only** is kept by the native side. It drops keys, pointer and text, so a fault in the
  interface cannot send them.
- The clipboard is off until the user shares it. Text of this computer goes over when the user
  pastes. Text of the remote computer comes here only after a copy key in the tab or the menu
  entry. Files are listed by name, and are saved only into a folder the user picks, under safe
  and free names.
- Keys are sent as characters, so every layout of this computer works. Shortcuts and all keys
  that have no character are sent as keys. A session can also send the keys by place, for a
  chosen layout of the remote computer.
- **Open in the app of this computer** hands the address, the user name and the size to the
  system client. It never gets a password. The `.rdp` file for it is readable only by the user
  and is deleted after two minutes.
- `ironrdp-pdu` is patched in `vendor/`: the license certificate of xrdp has a key of 505 bits,
  and the library asked for 512. The license exchange protects nothing. TLS does.

## Consequences

- xrdp before 0.10 cannot change its size. MobaRust connects once again in the new size and
  scales the picture after that. xrdp also takes only characters of the announced layout, so
  MobaRust announces the layout of the interface language.
- A server whose certificate is signed with SHA-1 is refused by the TLS library. The app of the
  computer can still open it.
- There is no sound and no H.264. RemoteFX and the graphics pipeline work.
- A temporary device license of a licensing server is not kept between connections.
- macOS accounts cannot sign in over VNC. The VNC password of Screen Sharing is the way there,
  through SSH, because macOS offers no VeNCrypt.
- VNC screens above 8,294,400 pixels (3840 × 2160) are refused by the library.
- `sspi` brings `heapless` 0.7 with unsound functions for smart cards. MobaRust uses no smart
  card here. The audit still shows them.
