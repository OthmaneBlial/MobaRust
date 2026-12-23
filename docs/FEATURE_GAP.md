# Feature gap: MobaXterm workflows vs MobaRust

MobaXterm behaviour below comes from its public documentation and widely
described behaviour, not from running it (it is Windows-only and not installed
here). Tabby notes (Tabby 1.0.238, from its public docs) are in
[TABBY_UX_STUDY.md](TABBY_UX_STUDY.md).

| MobaXterm workflow | MobaRust state | Proposed / done | Priority | Verification |
|---|---|---|---|---|
| Large tabbed terminal | Was capped at ~half the window | Full-height terminal, focus mode, hideable rail | P0 | Browser preview; native pending |
| Close tab / close others | Close only | Middle-click, context menu, close others, reopen closed (`Mod+Shift+T`) | P0 | Browser preview |
| Split terminals | Right/down splits with draggable dividers | Keep | P1 | Existing |
| Session tree with nested folders | Flat folder labels | Nested collapsible tree from `A/B` paths | P0 | Browser preview |
| Open a whole folder of sessions | Missing | "Open all" (4 concurrent), progress, cancel, retry, `--open-group` | P0 | Unit + real local sshd (14 sessions) |
| Import MobaXterm sessions | SSH, SFTP, direct Telnet, basic serial and direct RDP/VNC | `.mxtsessions`, `.moba` or `MobaXterm.ini` with a preview and merge choices. Windows-1252, UTF-8 and UTF-16 | P0 | Fixture import and saved-catalog checks, plus a local OpenSSH connection through an imported gateway. Import with a file written by MobaXterm remains open |
| Import passwords from MobaXterm | Not supported | Deliberately not imported (encrypted, not portable) | — | By design |
| Private-key path, gateway, X11 from MobaXterm bookmarks | Key and gateway imported. Other route settings are reported | Key paths, including `.ppk`, map to the matching file name under `~/.ssh`. SSH gateways become jump hosts | P2 | Community format study and local OpenSSH gateway test |
| PuTTY private keys | Ed25519 and ECDSA in PPK v2 and v3 | Choose the file for SSH private-key authentication. Encrypted keys use a vault passphrase | P2 | Real PuTTYgen output verified with both versions and password states. [Decoder details](../vendor/ssh-key/MOBARUST_PATCH.md) |
| SFTP side browser | Docked beside the active SSH terminal | Uses the same SSH connection. Resizable, remembers its width and visibility, and accepts file and folder drops | P1 | Native OpenSSH directory listing and Chromium layout and drop routing checks. Finder drag remains open |
| SSH tunnels | Local/remote/dynamic with manager | Keep; UI polish | P1 | Existing sshd tests |
| Multi-exec | Show explicitly selected terminals in a grid, broadcast input and stop with Escape | Keep | P1 | Browser and input-queue checks; native interaction pending |
| Syntax highlighting of terminal output | Missing | Sets for generic text, Linux logs and network devices, own rules, per session and per tab. Off by default | P1 | Unit tests, native Linux |
| Warn before pasting several lines | Only asked, without showing the text | Numbered preview with hidden characters named, editable, also for hidden characters in one line | P1 | Unit tests, native Linux |
| Log terminal output to a file | Only saving what a terminal still held | Automatic logs for every terminal or chosen sessions as text, HTML or raw, with file names, times, parts and a size limit. Off by default | P1 | Unit tests, native macOS and Linux |
| Macros / snippets | Present | Keep | P2 | Existing |
| Open selected sessions | Done (browser preview) | Group picker: tick sessions, open N, 4 at a time | P1 | — |
| Workspace restore | Done (browser preview) | Opt-in from the tab menu; stores only saved-session ids and plain local shells | P2 | — |
| Favorite (pinned) groups | Done (browser preview) | Star on a group pins it above the tree with Open all / choose; stored per device | P2 | — |
| X server | X11 forwarding to an X server you install | Finds XQuartz, Xorg, XWayland, WSLg or VcXsrv. Limited or full access per session. The terminal gives a next step when there is none. | — | Loopback display fixture, Xvfb and socket failure tests |
| Remote desktops | Experimental RDP and VNC | Quick Connect labels both protocols as experimental. RDP needs a separately supplied helper. | P2 | Helper and protocol fixtures. Connection to an installed RDP or VNC server remains open. |
