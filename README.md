<div align="center">

<img src="apps/desktop/src-tauri/icons/icon.svg" alt="" width="68" />

# MobaRust

**A free, open-source MobaXterm alternative for macOS, Windows and Linux.**

Keep your SSH sessions, terminals, file transfers and tunnels in one workspace.

[Download the v0.2.0 preview](#download) · [Watch the 34-second Mac demo](https://othmaneblial.github.io/MobaRust/#demo) · [Migration guide](docs/migration-from-mobaxterm.md) · [Website](https://othmaneblial.github.io/MobaRust/)

</div>

## Download

| Platform | v0.2.0 preview |
| --- | --- |
| macOS · Apple Silicon | [ARM64 DMG](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-macos-arm64.dmg) |
| macOS · Intel | [x64 DMG](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-macos-x64.dmg) |
| Windows · x64 | [EXE installer](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-windows-x64.exe) |
| Ubuntu / Debian · x64 | [DEB](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-linux-x64.deb) |
| Other Linux · x64 | [AppImage](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.2.0/MobaRust-0.2.0-linux-x64.AppImage) |

The preview builds lack publisher signatures. The macOS packages are ad hoc signed and lack notarization. [Release notes and SHA-256 files](https://github.com/OthmaneBlial/MobaRust/releases/tag/v0.2.0) · [Installation help](docs/release/preview-notes.md)

<img src="site/media/workspace-dark.webp" alt="MobaRust with a nested server list on the left and a terminal workspace on the right" width="100%" />

<sub>The screenshot shows the browser preview. The <a href="https://othmaneblial.github.io/MobaRust/#demo">34-second demo</a> shows the native Mac app connecting to a local OpenSSH server.</sub>

## Import and connect

1. Export a session folder from MobaXterm. In MobaRust, choose **Import MobaXterm sessions** in the sidebar and open the `.mxtsessions` export, a single-session `.moba` file or `MobaXterm.ini`.
2. Review the SSH and SFTP bookmarks in the preview. For duplicates, choose **Keep both**, **Replace** or **Skip**. The importer keeps supported connection settings and folder paths. Passwords stay out of the import.
3. In the group picker, select one imported SSH profile. If the results offer **Trust host keys…**, compare the displayed fingerprint with the one from your server administrator before accepting it. Once the shell opens, use the same picker to open the rest of the group.

The [migration guide](docs/migration-from-mobaxterm.md) covers private-key paths, jump hosts, skipped bookmark types and troubleshooting.

## Use the workspace

- **Terminals.** Open local shells and SSH sessions in tabs and splits. Search scrollback, zoom, switch between light and dark themes, or use focus mode.
- **Server groups.** Open a nested folder or select the profiles you need. MobaRust starts up to four connections at a time and shows which hosts are queued, connected or failed. You can cancel queued work and retry failed hosts. Run `mobarust --open-group "Production/Web"` to open a group from the command line.
- **Files and tunnels.** Transfer files over SFTP or SCP, edit remote text, and keep local, remote or SOCKS5 forwards alongside the terminal.
- **Session security.** SSH verifies host keys. Saved profiles keep credential references. Broadcast input requires explicitly selected terminals.

## Current development

The `main` branch adds a resizable SFTP sidebar on the active SSH connection, saving a local draft after SSH disconnects, a broadcast grid, bulk profile editing and Ed25519/ECDSA PuTTY keys in PPK v2 and v3. It also previews more bookmark types, with reasons for skipped settings. VNC and RDP remain experimental. The preview installers exclude the RDP helper.

The [test matrix](docs/TEST_MATRIX.md) records native macOS runs, local OpenSSH tests, browser tests and outstanding Windows and Linux runtime checks. The [roadmap](ROADMAP.md) tracks ongoing work.

## Build from source

You need Rust stable **1.90+**, Node.js **22**, pnpm **10**, and the [Tauri prerequisites](CONTRIBUTING.md).

```bash
git clone https://github.com/OthmaneBlial/MobaRust.git
cd MobaRust
pnpm --dir apps/desktop install --frozen-lockfile
cargo xtask check
pnpm --dir apps/desktop tauri dev
```

Run `./tools/local-protocol-lab.sh` for the local protocol suites. They use loopback listeners, disposable keys and temporary directories. [Safe testing](docs/security/safe-testing.md)

## Project links

[Keyboard shortcuts](docs/keyboard-shortcuts.md) · [Architecture](docs/architecture.md) · [Design system](DESIGN.md) · [Contributing](CONTRIBUTING.md) · [Threat model](docs/security/threat-model.md) · [Security policy](SECURITY.md) · [Report a bug](https://github.com/OthmaneBlial/MobaRust/issues/new/choose)

MobaRust is independent of Mobatek and MobaXterm. Licensed under [Apache-2.0](LICENSE).
