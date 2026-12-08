<div align="center">

<img src="apps/desktop/src-tauri/icons/icon.svg" alt="" width="96" />

# MobaRust

**An open-source, Rust-native MobaXterm alternative for macOS, Linux and Windows.**

Terminal tabs and splits · SSH with verified host keys · SFTP/SCP · tunnels · one-click server groups · MobaXterm import

[![Preview](https://img.shields.io/badge/preview-v0.2.0-ee6a2c?style=for-the-badge)](https://github.com/OthmaneBlial/MobaRust/releases/tag/v0.2.0)
[![Rust + Tauri](https://img.shields.io/badge/built_with-Rust_%2B_Tauri-3d4044?style=for-the-badge)](docs/architecture.md)
[![Apache 2.0](https://img.shields.io/badge/license-Apache_2.0-3d4044?style=for-the-badge)](LICENSE)

[Download](#download) · [Website](https://othmaneblial.github.io/MobaRust/) · [Docs](https://othmaneblial.github.io/MobaRust/docs.html) · [Roadmap](ROADMAP.md) · [Contribute](CONTRIBUTING.md)

</div>

<img src="docs/assets/workspace-dark.jpg" alt="MobaRust workspace: a session tree with nested Production and Web groups beside a full-height terminal" width="100%" />

<sub>Screenshots show 0.2.0 in browser-preview mode (the real React UI without the native runtime).</sub>

### See it run

[![Demo video: import a MobaXterm export, open a server group, trust its host key once and open a second shell on the same connection](docs/assets/demo-poster.jpg)](https://othmaneblial.github.io/MobaRust/#demo)

<sub>Click to watch the 34-second demo on the website (with sound): a real screen recording of the native Mac app against a local OpenSSH server.</sub>

## Why MobaRust

If you left Windows and MobaXterm behind, you lost a tool that keeps hundreds of servers one click away. MobaRust brings that workflow to macOS first, then Linux and Windows. It is open source and has no cloud account. Secrets stay in your operating system's vault.

- **The terminal gets the window.** The sidebar can be resized or collapsed (`⇧⌘B`). Focus mode (`⇧⌘↵`) hides everything but the terminal. Tabs and splits resize the PTY correctly.
- **Open a whole group at once.** Nested folders open with one click, or tick just the hosts you need. Connections open four at a time, with a status light per host, and you can cancel or retry the failures.
- **Bring your MobaXterm sessions.** The importer reads `.mxtsessions`, `.moba` and `MobaXterm.ini` files exported on Windows, on any operating system. It shows a preview and lets you choose merge, replace or skip for each duplicate. It never imports passwords.
- **Safety stays visible but quiet.** Host keys are always verified. Saved sessions hold only references to your credentials. Broadcast input and macros need explicit targets.

<table>
<tr>
<td width="50%" valign="top">

### Open selected servers

<img src="docs/assets/group-picker.jpg" alt="Choosing four of six web servers to open from the Production/Web group" width="100%" />

</td>
<td width="50%" valign="top">

### Dark and light

<img src="docs/assets/workspace-light.jpg" alt="The MobaRust workspace in the warm light theme" width="100%" />

</td>
</tr>
</table>

### Open a group from the command line

```bash
mobarust --open-group "Production/Web"
```

The name can be a full path, a case-insensitive match, or a unique leaf folder name. When a name is ambiguous, MobaRust lists the matches instead of guessing.

## What works on main

The feature list describes the current source. Use the versioned download
matrix below to check which preview installers are available.

| Area | Status |
| --- | --- |
| Terminal workspace | Local shells, tabs, splits, scrollback search, zoom, font and palette choices, and saving terminal output. Right-click paste is opt-in. |
| SSH | Keys, agent, jump hosts and reconnect tested against local OpenSSH. SSH wire fixtures cover password and keyboard-interactive authentication. Ed25519 and ECDSA PuTTY keys support PPK v2 and v3. |
| SFTP, SCP and remote editing | Loopback OpenSSH tests cover transfers and conflict checks. The Files panel shares the current SSH connection and remembers its size and visibility. The remote editor can save a local draft after disconnection. |
| Tunnels and groups | Local, remote and SOCKS5 tunnels carried real OpenSSH traffic. Groups can open all or selected profiles, including through `--open-group`. Four connections start at a time. |
| Saved sessions | Partial-name search, folders, duplicate, bulk editing and profile colors. The MobaXterm import preview accepts SSH, SFTP, direct Telnet, basic serial, and direct RDP and VNC bookmarks and explains skipped settings. Generated SSH exports were tested against local OpenSSH. |
| Broadcast input | Selected terminals appear in a grid and receive input only after approval. Escape stops delivery of queued input. Browser tests checked the input destinations and stop behavior. |
| Telnet and serial | Telnet negotiation and reconnect tested with a loopback fixture. The serial tests used local PTY pairs. |
| X11, VNC and RDP | X11 forwards to an existing local display. VNC and RDP are **experimental**. Normal installers exclude the RDP helper. |

Check the test matrix for native, loopback and browser evidence and the remaining acceptance checks. Run the localhost protocol suites with `./tools/local-protocol-lab.sh`. [Test matrix](docs/TEST_MATRIX.md)

<a id="download"></a>

## Download

| Platform | Download | Version |
| --- | --- | --- |
| macOS · Apple Silicon | [ARM64 DMG](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-macos-arm64.dmg) | 0.2.0 |
| macOS · Intel | [x64 DMG](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-macos-x64.dmg) | 0.2.0 |
| Windows · x64 | [Installer](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-windows-x64.exe) | 0.2.0 |
| Ubuntu / Debian · x64 | [DEB](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-linux-x64.deb) | 0.2.0 |
| Other Linux · x64 | [AppImage](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-linux-x64.AppImage) | 0.2.0 |

These are **preview builds**: macOS builds are ad hoc signed and not notarized, and no build has a publisher signature. [Release notes and SHA-256 files](https://github.com/OthmaneBlial/MobaRust/releases/tag/v0.2.0) · [Installation help](docs/release/preview-notes.md)

## Build from source

You need Rust stable **1.90+**, Node.js **22**, pnpm **10**, and the [Tauri prerequisites](CONTRIBUTING.md).

```bash
git clone https://github.com/OthmaneBlial/MobaRust.git
cd MobaRust
pnpm install --dir apps/desktop --frozen-lockfile
cargo xtask check
pnpm --dir apps/desktop tauri dev
```

```bash
./tools/local-protocol-lab.sh   # real SSH/SFTP/tunnel/Telnet/serial suites on loopback, with a cleanup check
```

The local tests use only loopback, disposable keys and temporary directories. They never touch your SSH config, Remote Login or firewall. [Safe testing](docs/security/safe-testing.md)

## Learn more

[Migrating from MobaXterm](docs/migration-from-mobaxterm.md) · [Keyboard shortcuts](docs/keyboard-shortcuts.md) · [Architecture](docs/architecture.md) · [Design system](DESIGN.md) · [Threat model](docs/security/threat-model.md) · [Security policy](SECURITY.md)

<div align="center">

[Report a bug](https://github.com/OthmaneBlial/MobaRust/issues/new/choose) · [Star MobaRust](https://github.com/OthmaneBlial/MobaRust/stargazers)

Independent project, not affiliated with Mobatek or MobaXterm. Licensed under [Apache-2.0](LICENSE).

</div>
