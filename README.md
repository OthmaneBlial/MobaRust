<div align="center">

<img src="apps/desktop/src-tauri/icons/icon.svg" alt="" width="88" />

# MobaRust

**Take your MobaXterm sessions to any computer.**

A free, open-source app for SSH, remote files and tunnels on macOS, Windows and Linux.

[**Download**](#download) · [**Watch the film (77 seconds)**](https://othmaneblial.github.io/MobaRust/#film) · [**Docs**](https://othmaneblial.github.io/MobaRust/docs.html)

<a href="https://othmaneblial.github.io/MobaRust/#film"><img src="site/media/workspace-dark.webp" alt="MobaRust with a server list on the left, a terminal in the middle and remote files on the right" width="100%" /></a>

</div>

## Switch from MobaXterm

1. In MobaXterm, right-click your sessions folder and export it.
2. In MobaRust, choose **Manage → Import from MobaXterm, PuTTY, SecureCRT or CSV** and open the file.
3. Check the list, then import it. Your folders come along. Passwords are never read.
4. Click a server. The first time, compare its fingerprint and choose **Trust and connect**.

<img src="site/media/import.webp" alt="Import preview listing 27 sessions with their folders, addresses and keys" width="100%" />

The [migration guide](docs/migration-from-mobaxterm.md) covers key files, gateways and common problems.

## What you can do

| | |
| --- | --- |
| **Open a whole folder** | Connect to every server in a folder with one click. Retry the ones that fail. |
| **Edit remote files** | Files sit next to the terminal and follow its `cd`. Double-click one, change it and save it back. |
| **Copy whole selections** | Choose many files and folders, copy them in one go and say once what happens to names in use. MobaRust compares SHA-256 sums afterwards and keeps dates and permissions. |
| **Two-panel file manager** | This computer on the left, the server on the right, over the open connection. `F5` copies, `F6` changes sides. |
| **Servers without SFTP** | Browse and copy through SCP by itself, with the terminal still open. |
| **Your own editor** | Open a server file in the editor you know. MobaRust asks before it uploads a save, and warns when the server copy changed. |
| **Drag files out** | Drop server files on the desktop or in another program. |
| **FTP and FTPS** | Servers that offer nothing else open in the same file manager. FTPS is the default, unknown certificates are shown before you type a password, and plain FTP is marked "Not encrypted". |
| **Use a serial console** | Presets for Cisco, Juniper, Arista and FortiGate, BREAK, local echo and line endings. Clear messages when the port is busy or unplugged. |
| **Move files with `sz` and `rz`** | Also over Telnet and on a serial console. MobaRust asks first and never replaces a file. |
| **Broadcast a command** | Pick several terminals and type once. Escape stops it. Each pane says whether it receives. |
| **Know where you are** | Mark sessions or folders as Production, Staging, Lab or your own name. The name is on the pane, the tab and the list. Production asks before you paste, broadcast, close, reconnect, delete or replace a file. |
| **Who and where** | The status bar names the user, the server and the folder of the pane you type in. `Mod+Shift+L` shows it large, with jump hosts and the proxy. |
| **Keep a set of tabs** | Save tabs, splits and names as a workspace. Open it later with every tab connected, or waiting until you need it. |
| **Arrange tabs** | Drag a tab beside another one and back. Splits stay together. Pin and color tabs, or open up to nine sessions as one grid. |
| **Detach a terminal** | Move a tab to its own window, for example on another screen, and bring it back. |
| **Compare servers** | See CPU, memory and disk for every open SSH connection. Click a value to go to its terminal. It follows a second `ssh` inside a tab, and shows results from Nagios, Icinga 2, Splunk, PRTG scripts and Netdata. Add your Splunk or PRTG server to see its alerts too. |
| **Use your password manager** | Sign in with passwords from Bitwarden, Vaultwarden, 1Password or KeePassXC. |
| **One login, many sessions** | Save a login once. A new password or user name applies to every session that uses it. |
| **See errors at once** | Color errors, warnings and addresses in the output, with sets for Linux logs and network devices and your own rules. Off until you turn it on. |
| **Reuse a command** | `Mod+Shift+H` lists what you typed in every tab. Choosing one puts it at the prompt without running it. The list is only in memory and never holds hidden input. |
| **Choose fonts and colors** | Any installed fixed-width font, or font files in the `fonts` folder of a portable copy. Built-in color schemes, your own, and imports from iTerm2 and Windows Terminal, also for one session. Two high-contrast themes for the whole window. |
| **Work in your language** | English, French, German, Spanish, Brazilian Portuguese, Russian, Ukrainian, Simplified Chinese and Arabic, which runs from right to left. The translations are new: [corrections are welcome](CONTRIBUTING.md#correct-a-translation). |
| **Copy from a server** | Let vim or tmux on a server copy to your clipboard. Off until you allow it, and no program can read your clipboard. |
| **Find your commands** | Jump from prompt to prompt, see which command failed and copy the output of the last one. Needs a few lines in your [shell setup](docs/shell-integration.md). |
| **See new output** | A tab that printed something while you were elsewhere gets a ring around its lamp and a brighter title until you open it. |
| **Use your shell** | bash, zsh, fish, Nushell, PowerShell 7, cmd, WSL, Git Bash, MSYS2 and Cygwin. MobaRust lists the ones you have, and you choose the one new terminals open. |
| **Search a terminal** | Find text or a regular expression in everything a terminal still holds. Each match is marked and counted, also in new output. |
| **Open links** | Point at a link to see where it goes, Ctrl+click or Cmd+click to open it. MobaRust asks when the text names another site. |
| **Copy and paste as you like** | With a right click, a middle click, or Ctrl+C and Ctrl+V. The menu has both too. |
| **Paste safely** | See pasted lines before they are sent, with hidden characters named. Edit or remove lines first. |
| **Keep a log** | Write every terminal, or only the servers you choose, to a text or HTML file. Off until you turn it on. |
| **Forward ports** | Local, remote and SOCKS5 tunnels, with jump hosts. Keep them in a session, or on their own so that they start with the app. |
| **Run a command everywhere** | See the exact command and servers first, try one, then the rest. Equal results are grouped, and the differences are shown. |
| **Let an AI tool help** | Claude Code, OpenCode and others can ask for a command on a server you allowed for a while. You see each command and decide. Off by default, never for production. [Set it up](docs/ai-tools.md) |
| **Check the network** | Ping, traceroute, ports, DNS records, TLS certificates, Wake-on-LAN and a subnet calculator. |
| **Connect through a proxy** | SOCKS5, HTTP, or a program such as `cloudflared`, also before a jump host. |
| **SSH keys and known hosts** | See, create and copy keys, and add one to a server you are connected to. Find and remove known servers. |
| **SSH certificates and agent** | Uses `<key>-cert.pub` next to a key and shows who it is for and until when. Can forward the agent to a server, off by default. |
| **Old devices and slow lines** | Five switches for old SSH algorithms, off by default and shown in the tab. Compression per session. |
| **X11 forwarding** | Finds XQuartz, Xorg, XWayland, WSLg or VcXsrv. Programs on the server get limited access unless you allow more. Off by default. |
| **Stay connected on the move** | Run the terminal of a session over Mosh, which survives a change of network. Uses the Mosh you installed. |
| **Web pages of devices** | Save the page of a switch, firewall or server controller and open it in a tab of its own, also through an SSH session. The page cannot use MobaRust, stays on its host and shows you a certificate nobody signed. |
| **Remote desktops** | Windows, Linux and VNC screens in a tab, also through an SSH session. The screen follows the size of the tab, with text and files over the clipboard when you allow it, and full screen. MobaRust checks the certificate before it sends your password. |
| **After the sign-in** | Run a command instead of the shell, open a root shell, or answer the questions of a router step by step with saved secrets (SSH, Telnet, serial). |
| **Use the keys you have** | RSA, Ed25519, ECDSA, cloud `.pem` files and PuTTY `.ppk` files. |
| **Hear about new versions** | MobaRust looks once a day in one small signed file on GitHub and sends nothing about you. Install it when you close the app, skip it, or turn the check off. |
| **Stay safe** | MobaRust refuses to connect when a known server's key changes. |

<img src="site/media/broadcast.webp" alt="Four terminals in a grid, each showing the result of the same command" width="100%" />

## Can you delete MobaXterm?

If you mostly use SSH and file transfers, try MobaRust for a week. Keep MobaXterm for now if you need:

- sound from a remote desktop
- a built-in X server (MobaRust forwards X11 to one you install, such as XQuartz)
- the Unix commands MobaXterm adds to Windows
- servers that only offer an RSA host key (the version after 0.3.0 connects to them)

MobaRust is a preview. Most hands-on testing so far has been on a Mac, and on Linux in a container. The newest parts were only compiled on Windows, not tried there. The [test matrix](docs/TEST_MATRIX.md) lists what was checked on each system.

## Download

| Your computer | Version 0.3.0 |
| --- | --- |
| Mac with Apple silicon | [DMG](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.0/MobaRust-0.3.0-macos-arm64.dmg) |
| Mac with Intel | [DMG](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.0/MobaRust-0.3.0-macos-x64.dmg) |
| Windows, 64-bit | [Installer](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.0/MobaRust-0.3.0-windows-x64.exe) |
| Ubuntu or Debian, x64 | [DEB](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.0/MobaRust-0.3.0-linux-x64.deb) |
| Other Linux, x64 | [AppImage](https://github.com/OthmaneBlial/MobaRust/releases/download/v0.3.0/MobaRust-0.3.0-linux-x64.AppImage) |

The installers are not signed, so your system may show a warning. [How to open them](docs/release/preview-notes.md)

The next version also comes as an RPM, a `tar.gz` and a portable ZIP for Windows, and for Linux on ARM64. [Packages and recipes](docs/release/packaging.md)

### Keep your data with the app

After version 0.3.0, MobaRust can keep its sessions and settings in a folder you choose, for example on a USB stick or in your backups. It uses the first of these:

1. The folder you give it: `mobarust -p /path/to/folder`
2. A folder named `portable-data` next to the app, if you create one
3. The usual place on your system

Saved passwords stay on each computer. To take them along, turn on **Encrypted password vault** in Settings.

### What leaves your computer

Only the connections you open, and once a day the request for the file with the newest version. That request has no identifier, and you can turn it off in Settings. When MobaRust breaks, it writes a short report on your computer and offers it at the next start. It is never sent.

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
