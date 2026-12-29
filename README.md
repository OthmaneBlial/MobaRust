<div align="center">

<img src="apps/desktop/src-tauri/icons/icon.svg" alt="" width="112" />

# MobaRust

### One of your servers is wrong. Find it, fix it, go back to sleep.

A free, open-source SSH app for Mac, Windows and Linux.<br>
Terminals, files, tunnels and remote desktops in one window. Your MobaXterm sessions can come too.

[**Download**](#download) &nbsp;·&nbsp; [**Watch the film**](https://othmaneblial.github.io/MobaRust/#film) &nbsp;·&nbsp; [**Try the panel**](https://othmaneblial.github.io/MobaRust/) &nbsp;·&nbsp; [**Docs**](https://othmaneblial.github.io/MobaRust/docs.html)

<a href="https://othmaneblial.github.io/MobaRust/#film"><img src="site/media/preview.webp" alt="Silent preview of the film: a folder opens, 24 lamps turn green, one command goes to every server, web-14 answers timeout = 3, and after the fix all lamps are green" width="100%" /></a>

<sub>The real app with 24 test servers. The film has sound and takes 68 seconds.</sub>

</div>

## It is 02:47

The shop is slow. You have 24 servers, and one of them has the wrong setting.

<table>
<tr>
<td width="50%" valign="top"><strong>02:47 · Open the folder</strong> 🟢<br>One click connects to every server in it.<br><br><img src="site/media/open.webp" alt="MobaRust connecting to a folder of 24 servers, 12 are connected" /></td>
<td width="50%" valign="top"><strong>02:49 · Ask them one thing</strong> 🟢<br>Equal answers are put together. The odd one stands alone.<br><br><img src="site/media/result.webp" alt="23 servers answer timeout = 30 and web-14 answers timeout = 3" /></td>
</tr>
<tr>
<td valign="top"><strong>02:50 · Fix the line</strong> 🟢<br>Files sit next to the terminal. Change one and save it back.<br><br><img src="site/media/editor.webp" alt="app.conf open in the built-in editor with timeout = 30" /></td>
<td valign="top"><strong>02:50 · Think for a second</strong> 🟢<br>A server marked Production asks before a file is replaced.<br><br><img src="site/media/ask.webp" alt="A question before saving: Production, are you sure?" /></td>
</tr>
</table>

## Bring your MobaXterm sessions

1. In MobaXterm, right-click your sessions folder and export it.
2. In MobaRust, use the menu above the session list, choose the MobaXterm import and open the file.
3. Check the list, then import it. Your folders come along. Passwords are never read.
4. Click a server. The first time, compare its fingerprint and choose **Trust and connect**.

<img src="site/media/import.webp" alt="The import window with 13 sessions, their folders and addresses, before anything is saved" width="100%" />

The [migration guide](docs/migration-from-mobaxterm.md) covers key files, gateways and common problems. PuTTY, SecureCRT and CSV files work too.

## What is in the window

<img src="site/media/terminals.webp" alt="Four terminals in a grid in the light theme, with the files of a server beside them" width="100%" />

Everything with a green light works today. What has a yellow light is in the code here, and in the next version. What is missing is in the [roadmap](ROADMAP.md).

### Terminals

- 🟢 **Arrange them.** Tabs, splits, zoom, up to nine sessions in one grid, pinned and colored tabs, and a window of its own for another screen. Workspaces open a whole set again.
- 🟢 **Type in several at once.** Pick the terminals and type. Escape stops it, and each pane says whether it receives.
- 🟢 **Find what you saw.** Text or regular expressions with every match counted, jumps from prompt to prompt ([setup](docs/shell-integration.md)), colored errors, and a list of what you typed (`Mod+Shift+H`), kept only in memory.
- 🟢 **Paste without surprises.** See the lines first, with hidden characters named.
- 🟢 **Use your shell.** bash, zsh, fish, Nushell, PowerShell 7, cmd, WSL, Git Bash, MSYS2 and Cygwin.
- 🟡 **Unix commands on Windows.** One click downloads BusyBox and opens its shell, with `ls`, `grep`, `sed`, `awk` and many more. cmd and PowerShell in MobaRust find most of them too, but PowerShell keeps its own `ls` and a few more. Windows stays as it is, and one button removes them.
- 🟢 **Make it yours.** Dark, light and high contrast, any fixed-width font, color schemes, also from iTerm2 and Windows Terminal, and nine languages. [Corrections are welcome](CONTRIBUTING.md#correct-a-translation).

### Files

- 🟢 **Beside the terminal.** SFTP and SCP, whole folders, progress and cancel. Double-click a file to change it.
- 🟢 **Two panels.** This computer on the left, the server on the right. `F5` copies, `F6` changes sides.
- 🟢 **Copies you can trust.** Broken copies resume, SHA-256 sums are compared, dates and permissions are kept.
- 🟢 **Your own editor.** MobaRust asks before it uploads a save, and warns when the copy on the server changed.
- 🟢 **More ways in.** FTP and FTPS, `sz` and `rz`, servers with SCP only, and dragging files out to the desktop.

### Many servers

- 🟢 **A folder in one click.** Four connections at a time. Retry the ones that fail.
- 🟢 **One command everywhere.** See the exact command and the servers first, try one, then the rest. Equal results are grouped.
- 🟢 **One overview.** Processor, memory and disk of all open servers, with alerts from Nagios, Icinga 2, Splunk, PRTG and Netdata.
- 🟢 **Know where you are.** Mark servers as Production, Staging, Lab or your own name. Production asks before you paste, broadcast, close or replace. `Mod+Shift+L` shows the server name large.

### Connections

- 🟢 **SSH.** Passwords, RSA, Ed25519, ECDSA and PuTTY `.ppk` keys, certificates, agents and agent forwarding, jump hosts, Mosh, proxies such as `cloudflared`, X11 forwarding to a server you install, and old algorithms by choice.
- 🟢 **Tunnels.** Local, remote and SOCKS5, in a session, or on their own so that they start with the app.
- 🟢 **Remote desktops.** Windows, Linux and VNC screens in a tab, also through SSH, with clipboard, files and full screen.
- 🟢 **Serial and Telnet.** Presets for Cisco, Juniper, Arista and FortiGate, BREAK, and a clear message when the port is busy.
- 🟢 **Web pages of devices.** The page of a switch or firewall in a closed tab of its own, also through SSH.
- 🟢 **Network tools.** Ping, traceroute, ports, DNS, TLS certificates, Wake-on-LAN and subnets.

### Safety

- 🟢 **A changed key stops the connection.** Always.
- 🟢 **Secrets stay out of files.** They are in the keychain of your system, in an encrypted vault you can carry, or read from Bitwarden, Vaultwarden, 1Password or KeePassXC.
- 🟢 **One login, many sessions.** A new password applies to every session that uses it.
- 🟢 **Anything that opens a door is off.** Agent forwarding, clipboard access for servers, session logs and AI tools wait until you turn them on.
- 🟢 **AI tools have to ask.** Claude Code, OpenCode and others can propose a command on a server you allowed for a while. You see each one and decide. Never for production. [Set it up](docs/ai-tools.md)

## Can you delete MobaXterm?

If you mostly use SSH and file transfers, try MobaRust next to it for a week. Keep MobaXterm for now if you need:

- sound from a remote desktop
- a built-in X server (MobaRust forwards X11 to one you install, such as XQuartz)
- the Unix commands MobaXterm adds to Windows (the next version has a smaller set, without Bash and `rsync`)

The [roadmap](ROADMAP.md) says what is needed to finish each of them.

MobaRust is a preview. Most hands-on testing so far has been on a Mac, and on Linux in a container. The newest parts were only compiled on Windows, not tried there. The [test matrix](docs/TEST_MATRIX.md) lists what was checked on each system.

## Download

Free, no account, no paid edition.

| Your computer | Version 0.3.1 |
| --- | --- |
| Mac with Apple silicon | [DMG](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-macos-arm64.dmg) |
| Mac with Intel | [DMG](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-macos-x64.dmg) |
| Windows, 64-bit | [Installer](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-windows-x64.exe) · [portable ZIP](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-windows-x64.zip) |
| Ubuntu or Debian | [DEB x64](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-linux-x64.deb) · [DEB ARM64](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-linux-arm64.deb) |
| Fedora | [RPM x64](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-linux-x64.rpm) · [RPM ARM64](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-linux-arm64.rpm) |
| Other Linux | [AppImage x64](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-linux-x64.AppImage) · [AppImage ARM64](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-linux-arm64.AppImage) · [tar.gz x64](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-linux-x64.tar.gz) · [tar.gz ARM64](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.1/MobaRust-0.3.1-linux-arm64.tar.gz) |

The installers are not signed yet, so your system may show a warning. [How to open them](docs/release/preview-notes.md). Signing is the [first thing on the roadmap](ROADMAP.md#1-signed-installers).

### Keep your data with the app

MobaRust can keep its sessions and settings in a folder you choose, for example on a USB stick or in your backups. It uses the first of these:

1. The folder you give it: `mobarust -p /path/to/folder`
2. A folder named `portable-data` next to the app, if you create one
3. The usual place on your system

Saved passwords stay on each computer. To take them along, turn on **Encrypted password vault** in Settings.

### What leaves your computer

Only the connections you open, and once a day the request for the file with the newest version. That request has no identifier, and you can turn it off in Settings. The Unix commands for Windows come from frippery.org, the site of their author, when you ask for them. When MobaRust breaks, it writes a short report on your computer and offers it at the next start. It is never sent.

## Build from source

You need Rust 1.90 or newer, Node.js 22, pnpm 10 and the [Tauri prerequisites](CONTRIBUTING.md).

```bash
git clone https://github.com/OthmaneBlial/MobaRust.git
cd MobaRust
pnpm --dir apps/desktop install --frozen-lockfile
pnpm --dir apps/desktop tauri dev
```

Run `cargo xtask check` before sending a change. `./tools/local-protocol-lab.sh` tests against real SSH servers on your own machine. Neither touches your SSH keys or servers.

## More

[Keyboard shortcuts](docs/keyboard-shortcuts.md) · [Architecture](docs/architecture.md) · [Roadmap](ROADMAP.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Report a problem](https://github.com/OthmaneBlial/MobaRust/issues/new/choose)

Licensed under [Apache 2.0](LICENSE). MobaRust is independent and not affiliated with Mobatek or MobaXterm.
