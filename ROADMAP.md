# MobaRust roadmap

**Updated 24 December 2026.** The published version is
[v0.3.0](https://github.com/OthmaneBlial/MobaRust/releases/tag/v0.3.0), a preview. `main` holds much
more and has not been released yet. The checklist up to v0.3.0 is in
[the roadmap of that version](https://github.com/OthmaneBlial/MobaRust/blob/v0.3.0/ROADMAP.md).

**Positioning:** always keep **Free, open-source MobaXterm alternative built with Rust**.

## On `main`, after v0.3.0

| Area | What is there |
| --- | --- |
| **Terminal** | Search with regular expressions, colored words, paste review, session logs, prompt marks and command history, links, broadcast in panes, fonts and color schemes, ZMODEM transfers, installed shells |
| **SSH** | Port forwards in sessions and on their own, SOCKS5, HTTP and program proxies, saved logins, Bitwarden, 1Password and KeePassXC, certificates, agent forwarding, keys and known hosts, old algorithms by choice, sign-in steps for routers and root shells, Mosh |
| **Files** | Two panels, checked and resumable copies, attributes, encodings, your own editor, drag out of the window, FTP and FTPS, servers without SFTP |
| **Work on many servers** | Panes from any tab, environments with warnings, workspaces, folders, PuTTY, SecureCRT and CSV import, a command on several servers, server overview, network tools, AI tools with approval |
| **Other protocols** | Web pages of devices, RDP and VNC in tabs, serial consoles with BREAK and presets |
| **The app** | Update check with signed information, local problem reports, settings search, nine languages, portable folder |

The [README](README.md) describes each of them and the [test matrix](docs/TEST_MATRIX.md) says how
each was checked.

## Next, in order

1. **Try `main` on real Windows, Linux and Mac computers.** Almost all new work was tried in the
   Linux app in a container and on an isolated Mac copy. On Windows it was compiled, not run.
2. **Release it.** The [packaging guide](docs/release/packaging.md) has the commands, also for the
   signed update information. The workflows stay disabled: use them only for an authorized tag.
3. **Sign the installers.** A Windows publisher certificate and an Apple Developer ID need accounts
   that only the maintainer can open.
4. **Submit the recipes** for Homebrew, Scoop, WinGet, Chocolatey and AUR once a release has the files.
5. **Have native speakers read the translations.**

## Not checked yet

- Real devices: switches and routers with old algorithms, BusyBox and Dropbear, serial adapters,
  controllers with web pages, printers with FTP, a sleeping computer on a cable
- Real servers: Windows Remote Desktop, RD Gateway, GNOME Remote Desktop, macOS Screen Sharing,
  FileZilla Server, IIS
- Files written by MobaXterm, SecureCRT and PuTTY themselves; the tests use files made from
  descriptions of the formats
- Accounts at 1Password, `cloudflared` and `aws ssm`, and AI tools other than the test client
- PowerShell, cmd and WSL on `main`, native file dialogs on Linux, several monitors, a screen reader
- Weeks of daily use, and transfers of hundreds of gigabytes

## Ideas without a date

- Sound and printers in remote desktops
- Edit the host and port of a saved session, and keep the old output when a terminal connects again
- XMODEM and YMODEM, once a maintained library with a permissive license exists
- Terminals that keep running after the window closes

## Rules

- GitHub Quality and Release workflows stay disabled. Run `cargo xtask check` and
  `cargo xtask pre-push-check` on your computer before a push.
- Tests use disposable servers on this computer, never personal SSH settings, keys or agents.
- A line in a document says what was checked and where. Compiled is not tested.
